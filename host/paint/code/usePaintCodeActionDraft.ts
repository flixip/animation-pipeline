// 「创建动作」dock 的草稿状态：草稿归这里管，属性值只在「属性」dock 里编辑。
// 打关键帧记录属性 dock 当前状态；选中帧时在属性 dock 改值会同步回该帧（同一份属性）。
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { CustomActionDef } from '../../../contract/schema/custom-actions.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { ActionWrap, Material } from '../../../contract/types.ts';
import type { PaintDockLayout } from '../docks/dock-layout.ts';
import { initActionEditor, reduceActionEditor } from './paint-code-action-model.ts';
import type { ActionEditorAction, ActionEditorState } from './paint-code-action-model.ts';
import type { PaintCodeState } from './usePaintCode.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;

export interface DraftEditing {
  readonly id: string;
  readonly initial: CustomActionDef | null;
}

interface LoadAction {
  readonly type: 'load';
  readonly initial: CustomActionDef | null;
  readonly material: Material;
  readonly current: Readonly<Record<string, number>>;
}

type DraftAction = ActionEditorAction | LoadAction;
type DraftState = ActionEditorState | null;

function reduceDraft(state: DraftState, action: DraftAction): DraftState {
  if (action.type === 'load') return initActionEditor(action.initial, action.material, action.current);
  return state === null ? null : reduceActionEditor(state, action);
}

function nextCustomId(actions: readonly ActionWrap[]): string {
  const used = new Set(actions.map((action) => action.id));
  let n = 1;
  while (used.has(`custom-${n}`)) n += 1;
  return `custom-${n}`;
}

export interface PaintCodeActionDraft {
  readonly editing: DraftEditing | null;
  readonly state: ActionEditorState | null;
  readonly open: boolean;
  readonly title: string;
  readonly dispatch: (action: ActionEditorAction) => void;
  readonly openNew: () => void;
  readonly openEdit: (action: ActionWrap) => void;
  readonly close: () => void;
  readonly syncLive: (values: Readonly<Record<string, number>>) => void;
  readonly forget: (id: string) => void;
}

/** 草稿控制器：挂在 PaintCodeDock 上，供顶部「创建」、动作行编辑与属性 dock 同步共用。 */
export function usePaintCodeActionDraft(
  proto: CodeProto,
  material: Material | null,
  code: PaintCodeState,
  layout: PaintDockLayout,
): PaintCodeActionDraft {
  const [draft, rawDispatch] = useReducer(reduceDraft, null as DraftState);
  const [editing, setEditing] = useState<DraftEditing | null>(null);
  const open = layout.isOpen('code-create');
  const currentProps = code.props;
  const dispatch = useCallback((action: ActionEditorAction) => { rawDispatch(action); }, [rawDispatch]);

  // 顶部「创建」把 dock 打开时自动开一份新草稿（0s 帧先记录属性 dock 当前状态）。
  useEffect(() => {
    if (!open || editing !== null || material === null) return;
    rawDispatch({ type: 'load', initial: null, material, current: currentProps });
    setEditing({ id: nextCustomId(material.actions), initial: null });
  }, [open, editing, material, currentProps, rawDispatch]);

  // 切换程序化素材时丢掉上一件的草稿并收起创建动作 dock。
  const protoKey = `${proto.file ?? ''}|${proto.kind}`;
  const protoRef = useRef(protoKey);
  useEffect(() => {
    if (protoRef.current === protoKey) return;
    protoRef.current = protoKey;
    setEditing(null);
    layout.close('code-create');
  }, [protoKey, layout]);

  const openNew = useCallback(() => {
    if (material === null) return;
    code.clearActionError();
    rawDispatch({ type: 'load', initial: null, material, current: code.props });
    setEditing({ id: nextCustomId(material.actions), initial: null });
    layout.open('code-create');
  }, [code, layout, material, rawDispatch]);

  const openEdit = useCallback((action: ActionWrap) => {
    if (material === null) return;
    const def = (proto.customActions ?? []).find((item) => item.id === action.id);
    if (def === undefined) return;
    code.clearActionError();
    rawDispatch({ type: 'load', initial: def, material, current: code.props });
    setEditing({ id: def.id, initial: def });
    layout.open('code-create');
  }, [code, layout, material, proto.customActions, rawDispatch]);

  const close = useCallback(() => {
    code.clearActionError();
    setEditing(null);
    layout.close('code-create');
  }, [code, layout]);

  const syncLive = useCallback((values: Readonly<Record<string, number>>) => {
    if (editing === null) return;
    rawDispatch({ type: 'syncLive', values });
  }, [editing, rawDispatch]);

  const forget = useCallback((id: string) => {
    if (editing?.id !== id) return;
    setEditing(null);
    layout.close('code-create');
  }, [editing, layout]);

  const title = editing?.initial === null || editing === null ? '创建动作' : '编辑动作';
  return { editing, state: draft, open, title, dispatch, openNew, openEdit, close, syncLive, forget };
}
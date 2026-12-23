// 绘画区右栏「动作」分区：固有动作只读试播；自定义包装可试播、编辑、删除、新建。
import { useState } from 'react';
import type { CustomActionDef } from '../../../contract/schema/custom-actions.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { ActionParams, ActionParamValue, ActionWrap, Material } from '../../../contract/types.ts';
import { resolveActionParams } from '../../../runtime/action-wrap.ts';
import { ActionParamFields } from '../../components/ui/ActionParamFields.tsx';
import { NumField } from '../../clip/NumField.tsx';
import { PaintCodeActionEditor } from './PaintCodeActionEditor.tsx';
import type { PaintCodeState } from './usePaintCode.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;

interface EditingState {
  readonly id: string;
  readonly def: CustomActionDef | null;
}

function nextCustomId(actions: readonly ActionWrap[]): string {
  const used = new Set(actions.map((action) => action.id));
  let n = 1;
  while (used.has(`custom-${n}`)) n += 1;
  return `custom-${n}`;
}

interface ActionRowProps {
  readonly action: ActionWrap;
  readonly code: PaintCodeState;
  readonly custom: boolean;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}

function ActionRow({ action, code, custom, onEdit, onDelete }: ActionRowProps) {
  const dur = code.durations[action.id] ?? action.dur;
  const active = code.playback?.actionId === action.id;
  const [params, setParams] = useState<ActionParams>(() => resolveActionParams(action));
  const setDur = (next: number): true => {
    code.setActionDur(action.id, next);
    return true;
  };
  const setParam = (id: string, value: ActionParamValue): void => {
    setParams((prev) => ({ ...prev, [id]: value }));
  };
  const busy = code.playback !== null || code.saving;
  return (
    <div className="code-action" data-testid={`code-action-${action.id}`}>
      <div className="code-action-top">
        <button
          type="button"
          className="code-play-btn"
          data-testid={`code-play-${action.id}`}
          title={active ? '重新从头播放这个动作' : '按当前 dur 烘焙并试播这个动作'}
          onClick={() => code.trigger(action.id, params)}
        >
          {active ? `播放中 · ${code.playback?.label ?? action.label}` : `播放 · ${action.label}`}
        </button>
        <label className="code-dur" title="动作时长（秒）">
          <span>时长</span>
          <NumField
            testId={`code-dur-${action.id}`}
            value={dur}
            step={0.1}
            min={0.1}
            disabled={action.lockDur || code.playback !== null}
            onCommit={setDur}
          />
          <span className="code-dur-unit">s</span>
        </label>
      </div>
      <ActionParamFields
        action={action}
        values={params}
        onChange={setParam}
        disabled={busy}
        testIdPrefix="code-param"
      />
      <div className="code-action-meta" data-testid={`code-frames-${action.id}`}>
        <span>{custom ? '自定义 · ' : ''}{action.lockDur ? '锁定时长' : '可调时长'}</span>
        <b>{code.frameCountOf(action.id)} 帧 @{code.fps}fps</b>
      </div>
      {custom ? (
        <div className="code-action-ops">
          <button type="button" data-testid={`code-edit-${action.id}`} disabled={busy} onClick={onEdit}>编辑</button>
          <button type="button" data-testid={`code-delete-${action.id}`} disabled={busy} onClick={onDelete}>删除</button>
        </div>
      ) : null}
    </div>
  );
}

export function PaintCodeActions({
  proto,
  code,
  material,
}: {
  readonly proto: CodeProto;
  readonly code: PaintCodeState;
  readonly material: Material;
}) {
  const actions = material.actions;
  const customDefs = proto.customActions ?? [];
  const customIds = new Set(customDefs.map((item) => item.id));
  const [editing, setEditing] = useState<EditingState | null>(null);

  const openNew = (): void => {
    code.clearActionError();
    setEditing({ id: nextCustomId(actions), def: null });
  };
  const openEdit = (action: ActionWrap): void => {
    const def = customDefs.find((item) => item.id === action.id);
    if (def === undefined) return;
    code.clearActionError();
    setEditing({ id: def.id, def });
  };
  const closeEditor = (): void => {
    code.clearActionError();
    setEditing(null);
  };
  const remove = async (id: string): Promise<void> => {
    code.clearActionError();
    if (editing?.id === id) setEditing(null);
    await code.deleteCustomAction(id);
  };

  return (
    <div className="part-bind-sect" data-testid="code-actions">
      <div className="skbound-head code-actions-head">
        <span>动作<span className="skbound-count">· {actions.length}</span></span>
        <button
          type="button"
          className="code-new-action"
          data-testid="code-new-action"
          disabled={code.saving || code.playback !== null}
          onClick={openNew}
        >
          ＋ 新建包装
        </button>
      </div>
      {actions.length === 0 ? <p className="note">没有声明动作包装。</p> : null}
      {actions.map((action) => (
        <ActionRow
          key={action.id}
          action={action}
          code={code}
          custom={customIds.has(action.id)}
          onEdit={() => openEdit(action)}
          onDelete={() => void remove(action.id)}
        />
      ))}
      {code.actionError === null ? null : <p className="note bad" data-testid="code-action-error">{code.actionError}</p>}
      {editing === null ? null : (
        <PaintCodeActionEditor
          key={`${editing.id}:${editing.def === null ? 'new' : 'edit'}`}
          id={editing.id}
          initial={editing.def}
          material={material}
          code={code}
          onDone={closeEditor}
        />
      )}
      {code.playback === null ? null : (
        <div className="row" data-testid="code-play-progress">
          <span>进度</span>
          <progress max={1} value={code.playback.progress} />
          <b>{Math.round(code.playback.progress * 100)}%</b>
        </div>
      )}
    </div>
  );
}
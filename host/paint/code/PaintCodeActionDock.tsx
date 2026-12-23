// 绘画区「动作」dock：未编辑时是入口（新建动作 / 编辑动作 → 级联可编辑动作按钮），
// 点入口后跳进既有的「创建动作 / 编辑动作」编辑器视图；与「属性」dock 可同屏并排在其下方。
import { useState } from 'react';
import type { CustomActionDef } from '../../../contract/schema/custom-actions.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { ActionWrap, Material } from '../../../contract/types.ts';
import { DockFrame } from '../../components/dock/DockFrame.tsx';
import { PaintCodeActionEditor } from './PaintCodeActionEditor.tsx';
import type { PaintCodeActionDraft } from './usePaintCodeActionDraft.ts';
import type { PaintCodeState } from './usePaintCode.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;

interface PickProps {
  readonly proto: CodeProto;
  readonly material: Material;
  readonly onEdit: (action: ActionWrap) => void;
}

function EditableActionList({ proto, material, onEdit }: PickProps) {
  const items = (proto.customActions ?? []).flatMap((def: CustomActionDef) => {
    const action = material.actions.find((item) => item.id === def.id);
    return action === undefined ? [] : [{ def, action }];
  });
  if (items.length === 0) {
    return <p className="note code-action-empty">还没有可编辑的自定义动作，先点「新建动作」。</p>;
  }
  return (
    <div className="code-action-pick" data-testid="code-edit-pick">
      {items.map(({ def, action }) => (
        <button
          key={def.id}
          type="button"
          className="code-action-pick-btn"
          data-testid={`code-edit-pick-${def.id}`}
          onClick={() => onEdit(action)}
        >
          <span>{action.label || def.label || def.id}</span>
          <em>{def.id}</em>
        </button>
      ))}
    </div>
  );
}

interface MenuProps {
  readonly proto: CodeProto;
  readonly material: Material;
  readonly code: PaintCodeState;
  readonly onNew: () => void;
  readonly onEdit: (action: ActionWrap) => void;
}

function ActionMenu({ proto, material, code, onNew, onEdit }: MenuProps) {
  const [pickOpen, setPickOpen] = useState(false);
  const busy = code.saving || code.playback !== null;
  return (
    <div className="code-action-menu" data-testid="code-action-menu">
      <div className="code-action-menu-btns">
        <button
          type="button"
          className="code-action-entry is-primary"
          data-testid="code-new-action"
          disabled={busy}
          onClick={onNew}
        >
          新建动作
        </button>
        <button
          type="button"
          className="code-action-entry"
          data-testid="code-edit-action"
          aria-expanded={pickOpen}
          disabled={busy}
          onClick={() => setPickOpen((prev) => !prev)}
        >
          编辑动作
        </button>
      </div>
      {pickOpen ? <EditableActionList proto={proto} material={material} onEdit={onEdit} /> : null}
    </div>
  );
}

export interface PaintCodeActionDockProps {
  readonly proto: CodeProto;
  readonly material: Material;
  readonly code: PaintCodeState;
  readonly draft: PaintCodeActionDraft;
}

export function PaintCodeActionDock({ proto, material, code, draft }: PaintCodeActionDockProps) {
  const editing = draft.editing;
  const state = draft.state;
  if (editing !== null && state !== null) {
    return (
      <DockFrame id="code-create" title={draft.title} summary={editing.id}>
        {draft.open ? (
          <PaintCodeActionEditor
            key={`${editing.id}:${editing.initial === null ? 'new' : 'edit'}`}
            id={editing.id}
            initial={editing.initial}
            material={material}
            code={code}
            state={state}
            dispatch={draft.dispatch}
            onDone={draft.close}
          />
        ) : null}
      </DockFrame>
    );
  }
  return (
    <DockFrame id="code-create" title="动作">
      <ActionMenu proto={proto} material={material} code={code} onNew={draft.openNew} onEdit={draft.openEdit} />
    </DockFrame>
  );
}
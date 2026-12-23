// 绘画区「属性」dock 内的动作分区：内置动作只读试播；自定义包装可试播、编辑、删除。
// 新建入口在顶部「动作」dock 的入口视图（新建动作 / 编辑动作），这里只列动作。
import { useState } from 'react';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { ActionParams, ActionParamValue, ActionWrap, Material } from '../../../contract/types.ts';
import { resolveActionParams } from '../../../runtime/action-wrap.ts';
import { ActionParamFields } from '../../components/ui/ActionParamFields.tsx';
import { NumField } from '../../clip/NumField.tsx';
import type { PaintCodeState } from './usePaintCode.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;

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
            disabled={code.playback !== null}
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
        <span>{custom ? '自定义 · ' : ''}可调时长</span>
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

export interface PaintCodeActionsProps {
  readonly proto: CodeProto;
  readonly code: PaintCodeState;
  readonly material: Material;
  readonly onEdit: (action: ActionWrap) => void;
  readonly onDeleted: (id: string) => void;
}

export function PaintCodeActions({ proto, code, material, onEdit, onDeleted }: PaintCodeActionsProps) {
  const actions = material.actions;
  const customDefs = proto.customActions ?? [];
  const customIds = new Set(customDefs.map((item) => item.id));
  const remove = async (id: string): Promise<void> => {
    code.clearActionError();
    onDeleted(id);
    await code.deleteCustomAction(id);
  };

  return (
    <div className="part-bind-sect" data-testid="code-actions">
      {actions.length === 0 ? <p className="note">没有声明动作包装。</p> : null}
      {actions.map((action) => (
        <ActionRow
          key={action.id}
          action={action}
          code={code}
          custom={customIds.has(action.id)}
          onEdit={() => onEdit(action)}
          onDelete={() => void remove(action.id)}
        />
      ))}
      {code.actionError === null ? null : <p className="note bad" data-testid="code-action-error">{code.actionError}</p>}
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
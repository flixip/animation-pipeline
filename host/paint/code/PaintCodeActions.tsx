// 绘画区「属性」dock 内的动作分区：动作按钮横排（宽度包裹文字），点击级联出时长 / 参数 / 帧数与操作，
// 右下角「播放」才真正试播；内置动作只读试播，自定义包装可试播、编辑、删除。
import { useEffect, useState } from 'react';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { ActionParams, ActionParamValue, ActionWrap, Material } from '../../../contract/types.ts';
import { resolveActionParams } from '../../../runtime/action-wrap.ts';
import { ActionParamFields } from '../../components/ui/ActionParamFields.tsx';
import { NumField } from '../../clip/NumField.tsx';
import type { PaintCodeState } from './usePaintCode.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;

interface PanelProps {
  readonly action: ActionWrap;
  readonly code: PaintCodeState;
  readonly custom: boolean;
  readonly onEdit: () => void;
  readonly onDelete: () => void;
}

function ActionPanel({ action, code, custom, onEdit, onDelete }: PanelProps) {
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
    <div className="code-action-form" data-testid={`code-action-form-${action.id}`}>
      <div className="code-action-fields">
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
        <ActionParamFields
          action={action}
          values={params}
          onChange={setParam}
          disabled={busy}
          testIdPrefix="code-param"
        />
      </div>
      <div className="code-action-meta" data-testid={`code-frames-${action.id}`}>
        <span>{custom ? '自定义 · 可调时长' : '可调时长'}</span>
        <b>{code.frameCountOf(action.id)} 帧 @{code.fps}fps</b>
      </div>
      <div className="code-action-foot">
        {custom ? (
          <>
            <button type="button" className="code-action-op" data-testid={`code-edit-${action.id}`} disabled={busy} onClick={onEdit}>编辑</button>
            <button type="button" className="code-action-op" data-testid={`code-delete-${action.id}`} disabled={busy} onClick={onDelete}>删除</button>
          </>
        ) : null}
        <button
          type="button"
          className="code-action-play"
          data-testid={`code-play-${action.id}`}
          disabled={code.saving}
          title={active ? '重新从头播放这个动作' : '按当前时长与参数试播这个动作'}
          onClick={() => code.trigger(action.id, params)}
        >
          {active ? '播放中' : '播放'}
        </button>
      </div>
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
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    if (selectedId !== null && !actions.some((action) => action.id === selectedId)) setSelectedId(null);
  }, [actions, selectedId]);
  const selected = actions.find((action) => action.id === selectedId);
  const remove = async (id: string): Promise<void> => {
    code.clearActionError();
    onDeleted(id);
    await code.deleteCustomAction(id);
  };

  return (
    <div className="part-bind-sect" data-testid="code-actions">
      {actions.length === 0 ? <p className="note">没有声明动作包装。</p> : null}
      {actions.length > 0 ? (
        <>
          <div className="code-action-tabs" data-testid="code-action-tabs">
            {actions.map((action) => (
              <button
                key={action.id}
                type="button"
                className={`code-action-tab${selectedId === action.id ? ' on' : ''}`}
                data-testid={`code-action-${action.id}`}
                aria-pressed={selectedId === action.id}
                title={`查看「${action.label}」的时长与参数`}
                onClick={() => setSelectedId((prev) => (prev === action.id ? null : action.id))}
              >
                {action.label}
              </button>
            ))}
          </div>
          {selected === undefined ? null : (
            <ActionPanel
              key={selected.id}
              action={selected}
              code={code}
              custom={customIds.has(selected.id)}
              onEdit={() => onEdit(selected)}
              onDelete={() => void remove(selected.id)}
            />
          )}
        </>
      ) : null}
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
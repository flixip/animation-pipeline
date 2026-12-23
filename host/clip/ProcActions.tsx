// 剪辑区右栏程序化实例 · 动作区：动作按钮横排，点击后级联出时长 / 参数 / 锁定关键帧 / 添加。
import { useEffect, useState } from 'react';
import type { CoreActionBlock } from '../../contract/schema/clip-action-block.ts';
import type { ClipCore, ClipInstance } from '../../contract/schema/clip-core.ts';
import type { ActionParamValue, ActionParams, ActionWrap } from '../../contract/types.ts';
import { actionLabelWithParams, resolveActionParams } from '../../runtime/action-wrap.ts';
import { ActionParamFields } from '../components/ui/ActionParamFields.tsx';
import { CoreEditError, MIN_DUR, round4 } from '../app/core-errors.ts';
import { actionFrameCount, bakeCoreAction } from '../app/core-prop-edit.ts';
import { isFramePairLocked } from '../app/core-frame-locks.ts';
import { NumField } from './NumField.tsx';

function useActionParams(action: ActionWrap, existing: CoreActionBlock | undefined) {
  const [params, setParams] = useState<ActionParams>(() => resolveActionParams(action, existing?.params));
  useEffect(() => {
    setParams(resolveActionParams(action, existing?.params));
  }, [action, existing?.params]);
  const change = (id: string, value: ActionParamValue): void => setParams((prev) => ({ ...prev, [id]: value }));
  return [params, change] as const;
}

interface ActionEditorProps {
  readonly clip: ClipCore;
  readonly instance: ClipInstance;
  readonly action: ActionWrap;
  readonly localT: number;
  readonly inside: boolean;
  readonly fps: number;
  readonly propDefaults: Readonly<Record<string, number>>;
  readonly onCommit: (next: ClipCore, note: string) => void;
  readonly onFail: (message: string) => void;
}

interface ActionFormProps {
  readonly action: ActionWrap;
  readonly dur: number;
  readonly params: ActionParams;
  readonly lock: boolean;
  readonly forcedLock: boolean;
  readonly locked: boolean;
  readonly frames: number;
  readonly overNote: string;
  readonly inside: boolean;
  readonly disabledAdd: boolean;
  readonly addTitle: string;
  readonly onDur: (next: number) => true;
  readonly onParam: (id: string, value: ActionParamValue) => void;
  readonly onLock: (next: boolean) => void;
  readonly onAdd: () => void;
}

function ActionForm(props: ActionFormProps) {
  const { action, dur, params, lock, forcedLock, locked, frames, overNote, inside, disabledAdd, addTitle } = props;
  return (
    <>
      <div className="ci-action-fields">
        <label className="ci-action-dur">
          <span>时长</span>
          <NumField
            testId={`ci-action-dur-${action.id}`}
            value={dur}
            step={0.1}
            min={0.1}
            disabled={forcedLock}
            onCommit={props.onDur}
          />
          <span className="ci-unit">s</span>
        </label>
        <ActionParamFields
          action={action}
          values={params}
          onChange={props.onParam}
          testIdPrefix="ci-action-param"
        />
      </div>
      <label
        className="ci-check ci-action-lock"
        title={forcedLock ? '该动作默认锁定起止关键帧' : '勾选后添加时用锁帧固定动作起止间隔'}
      >
        <input
          type="checkbox"
          data-testid={`ci-action-lock-${action.id}`}
          checked={forcedLock || lock}
          disabled={forcedLock}
          onChange={(event) => props.onLock(event.target.checked)}
        />
        <span>锁定关键帧</span>
      </label>
      <div className="ci-action-foot">
        <span className="ci-proc-meta" data-testid={`ci-action-meta-${action.id}`}>
          {frames} 帧{locked ? ' · 锁帧' : ''}{overNote}
        </span>
        <button
          type="button"
          className="ci-btn ci-action-add"
          data-testid={`ci-action-bake-${action.id}`}
          disabled={!inside || disabledAdd}
          title={addTitle}
          onClick={props.onAdd}
        >
          添加
        </button>
      </div>
    </>
  );
}

function ActionEditor({ clip, instance, action, localT, inside, fps, propDefaults, onCommit, onFail }: ActionEditorProps) {
  const existing = (instance.actionBlocks ?? []).find(
    (block) => block.actionId === action.id && Math.abs(block.at - localT) <= 1e-6,
  );
  const [dur, setDur] = useState(existing?.dur ?? action.dur);
  useEffect(() => setDur(existing?.dur ?? action.dur), [action, existing?.id, existing?.dur]);
  const [params, setParam] = useActionParams(action, existing);
  const existingLocked = existing !== undefined && isFramePairLocked(instance, existing.at, existing.at + existing.dur);
  const forcedLock = action.lockDur || existingLocked;
  const [lock, setLock] = useState(forcedLock);
  useEffect(() => setLock(forcedLock), [forcedLock, localT]);
  const locked = forcedLock || lock;
  const remaining = round4(Math.max(0, instance.existence.dur - localT));
  const over = round4(localT + dur) > round4(instance.existence.dur) + 1e-6;
  const shrunkDur = over && !locked ? Math.min(dur, remaining) : dur;
  const frames = actionFrameCount(shrunkDur, fps);
  const tooShort = remaining < MIN_DUR - 1e-6;
  const label = actionLabelWithParams(action, params);
  const overNote = over ? (locked ? ' · 超出（已锁帧）' : ` · 自动缩到 ${shrunkDur.toFixed(2)}s`) : '';
  const addTitle = over
    ? locked
      ? '动作超出剩余存在区间且锁定关键帧：点击查看原因'
      : `超出剩余 ${remaining}s：点击添加会自动缩到 ${shrunkDur}s`
    : '从当前播放头添加动作（记录起止帧与动作内属性关键帧）';
  const bake = (): void => {
    try {
      const next = bakeCoreAction(clip, instance.id, action, localT, fps, dur, propDefaults, params, lock);
      const note = over && !locked
        ? `从 ${localT}s 加动作「${label}」：超出可用时长，已自动缩到 ${shrunkDur}s（${frames} 帧）`
        : `从 ${localT}s 加动作「${label}」${frames} 帧${locked ? '（锁定关键帧）' : ''}`;
      onCommit(next, note);
    } catch (error) {
      if (!(error instanceof CoreEditError)) throw error;
      onFail(error.message);
    }
  };
  return (
    <div className="ci-action-form" data-testid={`ci-action-row-${action.id}`}>
      <ActionForm
        action={action}
        dur={dur}
        params={params}
        lock={lock}
        forcedLock={forcedLock}
        locked={locked}
        frames={frames}
        overNote={overNote}
        inside={inside}
        disabledAdd={over && tooShort}
        addTitle={addTitle}
        onDur={(next) => {
          setDur(Number.isFinite(next) && next > 0 ? Math.round(next * 1000) / 1000 : action.dur);
          return true;
        }}
        onParam={setParam}
        onLock={setLock}
        onAdd={bake}
      />
    </div>
  );
}

export function ProcActionsBlock({ clip, instance, actions, localT, inside, fps, propDefaults, onCommit, onFail }: {
  readonly clip: ClipCore;
  readonly instance: ClipInstance;
  readonly actions: readonly ActionWrap[];
  readonly localT: number;
  readonly inside: boolean;
  readonly fps: number;
  readonly propDefaults: Readonly<Record<string, number>>;
  readonly onCommit: (next: ClipCore, note: string) => void;
  readonly onFail: (message: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    if (selectedId !== null && !actions.some((action) => action.id === selectedId)) setSelectedId(null);
  }, [actions, selectedId]);
  if (actions.length === 0) return null;
  const selected = actions.find((action) => action.id === selectedId);
  return (
    <div data-testid="ci-proc-actions">
      <div className="skbound-head ci-actions-head">动作区</div>
      <div className="ci-action-tabs" data-testid="ci-action-tabs">
        {actions.map((action) => (
          <button
            key={action.id}
            type="button"
            className={`ci-action-tab${selectedId === action.id ? ' on' : ''}`}
            data-testid={`ci-action-tab-${action.id}`}
            aria-pressed={selectedId === action.id}
            title={`选择「${action.label}」，在下方填参数后从播放头添加`}
            onClick={() => setSelectedId(action.id)}
          >
            {action.label}
          </button>
        ))}
      </div>
      {selected === undefined ? null : (
        <ActionEditor
          key={`${instance.id}:${selected.id}`}
          clip={clip}
          instance={instance}
          action={selected}
          localT={localT}
          inside={inside}
          fps={fps}
          propDefaults={propDefaults}
          onCommit={onCommit}
          onFail={onFail}
        />
      )}
    </div>
  );
}
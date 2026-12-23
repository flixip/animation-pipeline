// 动作包装编辑器的两块表单：顶部元信息（名称 / 时长 / 曲线）与底部选中帧（时间 / 全部属性值 / 删帧 / 打帧）。
import { useEffect, useRef } from 'react';
import type { Dispatch } from 'react';
import type { CustomActionEasing } from '../../../contract/schema/custom-actions.ts';
import type { Material } from '../../../contract/types.ts';
import { Field } from '../../components/ui/Field.tsx';
import { formatNum, sampleFrames, shortLabelOf } from './paint-code-action-model.ts';
import type { ActionEditorAction, ActionEditorState, FrameDraft, PropEntry } from './paint-code-action-model.ts';

const parseNum = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text));

/** 草稿变化（定位 / 拖帧 / 改值 / 改时长）时把全部属性的帧快照插值写回预览属性。 */
export function useActionPreview(
  state: ActionEditorState,
  material: Material,
  setProp: (id: string, value: number) => void,
): void {
  const tickRef = useRef(0);
  useEffect(() => {
    if (state.previewTick === 0 || state.previewTick === tickRef.current) return;
    tickRef.current = state.previewTick;
    const propIds = Object.keys(state.frames[0]?.values ?? {});
    for (const prop of propIds) {
      if (material.properties[prop]?.writable !== true) continue;
      const value = sampleFrames(state.frames, prop, state.playhead, state.easing);
      if (Number.isFinite(value)) setProp(prop, value);
    }
  }, [state, material, setProp]);
}

export function ActionMetaFields({
  state, dispatch,
}: {
  readonly state: ActionEditorState;
  readonly dispatch: Dispatch<ActionEditorAction>;
}) {
  return (
    <>
      <div className="row code-editor-name">
        <Field label="名称">
          <input
            type="text"
            data-testid="code-editor-label"
            value={state.label}
            placeholder="例如：摆头"
            onChange={(event) => dispatch({ type: 'label', value: event.target.value })}
          />
        </Field>
        <Field label="时长">
          <input
            type="number"
            data-testid="code-editor-dur"
            min={0.1}
            step={0.1}
            value={state.durText}
            onChange={(event) => dispatch({ type: 'dur', text: event.target.value })}
          />
          <span className="code-editor-unit">s</span>
        </Field>
      </div>
      <div className="row code-editor-opts">
        <Field label="曲线">
          <select
            data-testid="code-editor-easing"
            value={state.easing}
            onChange={(event) => dispatch({ type: 'easing', value: event.target.value as CustomActionEasing })}
          >
            <option value="linear">线性</option>
            <option value="inOut">平滑（缓入缓出）</option>
          </select>
        </Field>
      </div>
    </>
  );
}

interface FrameRowProps {
  readonly state: ActionEditorState;
  readonly frame: FrameDraft;
  readonly dispatch: Dispatch<ActionEditorAction>;
  readonly saving: boolean;
}

function FrameTimeRow({ state, frame, dispatch, saving }: FrameRowProps) {
  return (
    <div className="code-mt-frame-fields">
      <label className="code-mt-field">
        <span>时间</span>
        <input
          type="number"
          data-testid="code-key-t"
          min={0}
          max={state.dur}
          step={0.05}
          value={formatNum(frame.t)}
          onChange={(event) => {
            const t = parseNum(event.target.value);
            if (Number.isFinite(t)) dispatch({ type: 'moveFrame', frameId: frame.id, t });
          }}
        />
        <em>s</em>
      </label>
      <button
        type="button"
        className="code-mt-del"
        data-testid="code-key-delete"
        disabled={saving}
        onClick={() => dispatch({ type: 'deleteFrame', frameId: frame.id })}
      >
        删帧
      </button>
    </div>
  );
}

function FrameValueGrid({
  frame, props, dispatch, saving,
}: {
  readonly frame: FrameDraft;
  readonly props: readonly PropEntry[];
  readonly dispatch: Dispatch<ActionEditorAction>;
  readonly saving: boolean;
}) {
  return (
    <div className="code-mt-fields" data-testid="code-mt-values">
      {props.map(([prop, spec]) => (
        <label key={prop} className="code-mt-prop" title={spec.label}>
          <span>{shortLabelOf(spec)}</span>
          <input
            type="number"
            data-testid={`code-key-v-${prop}`}
            step={spec.step ?? 1}
            min={spec.min}
            max={spec.max}
            disabled={saving}
            value={frame.values[prop] ?? ''}
            onChange={(event) => dispatch({ type: 'setFrameValue', frameId: frame.id, prop, v: event.target.value })}
          />
          <em>{spec.unit ?? ''}</em>
        </label>
      ))}
    </div>
  );
}

export interface ActionFramePanelProps {
  readonly state: ActionEditorState;
  readonly dispatch: Dispatch<ActionEditorAction>;
  readonly props: readonly PropEntry[];
  readonly liveProps: Readonly<Record<string, number>>;
  readonly saving: boolean;
}

export function ActionFramePanel({ state, dispatch, props, liveProps, saving }: ActionFramePanelProps) {
  const frame = state.frames.find((item) => item.id === state.selectedFrameId);
  const addAt = Math.round(state.playhead * 100) / 100;
  return (
    <div className="code-mt-frame" data-testid="code-mt-frame">
      <div className="code-mt-frame-head">
        <span>{frame === undefined ? '未选中关键帧' : `选中帧 · ${formatNum(frame.t)}s`}</span>
        <button
          type="button"
          className="code-mt-add"
          data-testid="code-mt-add"
          disabled={saving}
          onClick={() => dispatch({ type: 'addFrame', t: addAt, live: liveProps })}
        >
          ＋ 在 {formatNum(addAt)}s 打关键帧
        </button>
      </div>
      {frame === undefined ? null : (
        <>
          <FrameTimeRow state={state} frame={frame} dispatch={dispatch} saving={saving} />
          <FrameValueGrid frame={frame} props={props} dispatch={dispatch} saving={saving} />
        </>
      )}
    </div>
  );
}
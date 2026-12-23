// 动作包装编辑器的两块表单：顶部元信息（名称 / 时长 / 曲线 / 锁定）与底部选中帧（时间 / 值 / 删帧 / 打帧）。
import { useEffect, useRef } from 'react';
import type { Dispatch } from 'react';
import type { CustomActionEasing } from '../../../contract/schema/custom-actions.ts';
import type { Material } from '../../../contract/types.ts';
import { Field } from '../../components/ui/Field.tsx';
import { formatNum, sampleDraft, shortLabelOf } from './paint-code-action-model.ts';
import type { ActionEditorAction, ActionEditorState } from './paint-code-action-model.ts';

const parseNum = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text));

/** 草稿变化（定位 / 拖帧 / 改值 / 改时长）时把各开启轨道的插值写回预览属性。 */
export function useActionPreview(
  state: ActionEditorState,
  material: Material,
  setProp: (id: string, value: number) => void,
): void {
  const tickRef = useRef(0);
  useEffect(() => {
    if (state.previewTick === 0 || state.previewTick === tickRef.current) return;
    tickRef.current = state.previewTick;
    for (const [prop, draft] of Object.entries(state.drafts)) {
      if (!draft.on || material.properties[prop]?.writable !== true) continue;
      const value = sampleDraft(draft.keys, state.playhead, state.easing);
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
            disabled={state.lockDur}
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
        <label className="code-editor-lock" title="锁定时长后剪辑区不能拉伸">
          <input
            type="checkbox"
            data-testid="code-editor-lock"
            checked={state.lockDur}
            onChange={(event) => dispatch({ type: 'lock', value: event.target.checked })}
          />
          <span>锁定关键帧时长</span>
        </label>
      </div>
    </>
  );
}

export interface ActionFramePanelProps {
  readonly state: ActionEditorState;
  readonly dispatch: Dispatch<ActionEditorAction>;
  readonly material: Material;
  readonly liveProps: Readonly<Record<string, number>>;
  readonly saving: boolean;
}

export function ActionFramePanel({ state, dispatch, material, liveProps, saving }: ActionFramePanelProps) {
  const prop = state.selectedProp;
  const draft = prop === null ? undefined : state.drafts[prop];
  const selectedKey = draft?.keys.find((key) => key.id === state.selectedKeyId);
  const spec = prop === null ? undefined : material.properties[prop];
  const addKey = (): void => {
    const target = prop !== null && draft?.on === true
      ? prop
      : Object.entries(state.drafts).find(([, item]) => item.on)?.[0] ?? null;
    const targetSpec = target === null ? undefined : material.properties[target];
    if (target === null || targetSpec === undefined) {
      dispatch({ type: 'error', message: '先勾选一个参与变化的属性轨道' });
      return;
    }
    dispatch({ type: 'addKey', prop: target, t: state.playhead, spec: targetSpec, live: liveProps[target] ?? Number.NaN });
  };
  return (
    <div className="code-mt-frame" data-testid="code-mt-frame">
      <div className="code-mt-frame-head">
        <span>{selectedKey === undefined || spec === undefined ? '未选中关键帧' : `选中帧 · ${shortLabelOf(spec)}`}</span>
        <button type="button" className="code-mt-add" data-testid="code-mt-add" disabled={saving} onClick={addKey}>
          ＋ 在 {formatNum(state.playhead)}s 打关键帧
        </button>
      </div>
      {selectedKey === undefined || prop === null || spec === undefined || draft?.on !== true ? null : (
        <div className="code-mt-frame-fields">
          <label className="code-mt-field">
            <span>时间</span>
            <input
              type="number"
              data-testid="code-key-t"
              min={0}
              max={state.dur}
              step={0.05}
              value={formatNum(selectedKey.t)}
              onChange={(event) => {
                const t = parseNum(event.target.value);
                if (Number.isFinite(t)) dispatch({ type: 'moveKey', prop, keyId: selectedKey.id, t });
              }}
            />
            <em>s</em>
          </label>
          <label className="code-mt-field">
            <span>值</span>
            <input
              type="number"
              data-testid="code-key-v"
              step={spec.step ?? 1}
              min={spec.min}
              max={spec.max}
              value={selectedKey.v}
              onChange={(event) => dispatch({ type: 'setKeyValue', prop, keyId: selectedKey.id, v: event.target.value })}
            />
            <em>{spec.unit ?? ''}</em>
          </label>
          <button
            type="button"
            className="code-mt-del"
            data-testid="code-key-delete"
            disabled={saving}
            onClick={() => dispatch({ type: 'deleteKey' })}
          >
            删帧
          </button>
        </div>
      )}
    </div>
  );
}


// 绘画区自定义动作包装编辑器：包装 = 一组全局关键帧（记录全部连续属性），内嵌单段 block 时间轴真打关键帧。
// 表单草稿与 reducer 在 paint-code-action-model.ts / usePaintCodeActionDraft.ts；属性值只在「属性」dock 编辑。
import { useEffect, useRef } from 'react';
import type { Dispatch } from 'react';
import type { CustomActionDef } from '../../../contract/schema/custom-actions.ts';
import type { Material } from '../../../contract/types.ts';
import { PaintCodeMiniTimeline } from './PaintCodeMiniTimeline.tsx';
import { ActionFramePanel, ActionMetaFields, useActionPreview } from './PaintCodeActionEditorParts.tsx';
import { buildDef, editablePropsOf } from './paint-code-action-model.ts';
import type { ActionEditorAction, ActionEditorState } from './paint-code-action-model.ts';
import { useDraftPreview } from './useDraftPreview.ts';
import type { PaintCodeState } from './usePaintCode.ts';

export interface PaintCodeActionEditorProps {
  readonly id: string;
  readonly initial: CustomActionDef | null;
  readonly material: Material;
  readonly code: PaintCodeState;
  readonly state: ActionEditorState;
  readonly dispatch: Dispatch<ActionEditorAction>;
  readonly onDone: () => void;
}

export function PaintCodeActionEditor({ id, initial, material, code, state, dispatch, onDone }: PaintCodeActionEditorProps) {
  const props = editablePropsOf(material, initial);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const preview = useDraftPreview(state, material, dispatch);
  useActionPreview(state, material, code.setProp);
  useEffect(() => { rootRef.current?.scrollIntoView({ block: 'nearest' }); }, []);

  const submit = async (): Promise<void> => {
    preview.stop();
    const built = buildDef(state, props, id);
    if (built.error !== undefined) { dispatch({ type: 'error', message: built.error }); return; }
    dispatch({ type: 'error', message: null });
    if (await code.saveCustomAction(built.def)) onDone();
  };

  return (
    <div ref={rootRef} className="code-editor" data-testid="code-action-editor">
      {/* 时间轴相关（时间 / 打关键帧 / 删帧 / 试播）放上半区，紧贴上方属性 dock 方便联动查看；名称等元信息放底部。 */}
      <PaintCodeMiniTimeline
        name={state.label.trim()}
        dur={state.dur}
        fps={code.fps}
        playhead={state.playhead}
        selectedFrameId={state.selectedFrameId}
        frames={state.frames}
        onSeek={(t) => { preview.stop(); dispatch({ type: 'seek', t }); }}
        onSelectFrame={(frameId) => { preview.stop(); dispatch({ type: 'selectFrame', frameId }); }}
        onMoveFrame={(frameId, t) => { preview.stop(); dispatch({ type: 'moveFrame', frameId, t }); }}
      />
      <ActionFramePanel state={state} dispatch={dispatch} liveProps={code.props} saving={code.saving} />
      <div className="btns code-editor-preview-row">
        <button
          type="button"
          data-testid="code-editor-preview"
          aria-pressed={preview.previewing}
          title={preview.previewing ? '停止试播' : '按当前草稿从头试播（不保存）'}
          disabled={code.saving}
          onClick={preview.toggle}
        >
          {preview.previewing ? '停止' : '试播'}
        </button>
      </div>
      <div className="code-editor-meta">
        <ActionMetaFields state={state} dispatch={dispatch} />
        {state.error === null ? null : <p className="note bad" data-testid="code-editor-error">{state.error}</p>}
        {code.actionError === null ? null : <p className="note bad" data-testid="code-save-error">{code.actionError}</p>}
      </div>
      <div className="btns">
        <button type="button" data-testid="code-editor-save" disabled={code.saving} onClick={() => void submit()}>
          {code.saving ? '保存中…' : '保存包装'}
        </button>
        <button type="button" data-testid="code-editor-cancel" disabled={code.saving} onClick={() => { preview.stop(); onDone(); }}>
          取消
        </button>
      </div>
    </div>
  );
}
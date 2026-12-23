// 绘画区自定义动作包装编辑器：包装 = 一组全局关键帧（记录全部连续属性），内嵌单段 block 时间轴真打关键帧。
// 表单草稿与 reducer 在 paint-code-action-model.ts；这里只接 reducer、预览、试播与保存。
import { useEffect, useReducer, useRef } from 'react';
import type { CustomActionDef } from '../../../contract/schema/custom-actions.ts';
import type { Material } from '../../../contract/types.ts';
import { PaintCodeMiniTimeline } from './PaintCodeMiniTimeline.tsx';
import { ActionFramePanel, ActionMetaFields, useActionPreview } from './PaintCodeActionEditorParts.tsx';
import { buildDef, editablePropsOf, initActionEditor, reduceActionEditor } from './paint-code-action-model.ts';
import { useDraftPreview } from './useDraftPreview.ts';
import type { PaintCodeState } from './usePaintCode.ts';

export interface PaintCodeActionEditorProps {
  readonly id: string;
  readonly initial: CustomActionDef | null;
  readonly material: Material;
  readonly code: PaintCodeState;
  readonly onDone: () => void;
}

export function PaintCodeActionEditor({ id, initial, material, code, onDone }: PaintCodeActionEditorProps) {
  const props = editablePropsOf(material, initial);
  const [state, dispatch] = useReducer(
    reduceActionEditor,
    { initial, material, current: code.props },
    (arg) => initActionEditor(arg.initial, arg.material, arg.current),
  );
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
      <div className="code-editor-title">
        <span>{initial === null ? '新建包装' : '编辑包装'}</span>
        <span className="muted">{id}</span>
      </div>
      <ActionMetaFields state={state} dispatch={dispatch} />
      <PaintCodeMiniTimeline
        name={state.label.trim()}
        dur={state.dur}
        fps={code.fps}
        playhead={state.playhead}
        selectedFrameId={state.selectedFrameId}
        frames={state.frames}
        props={props}
        onSeek={(t) => { preview.stop(); dispatch({ type: 'seek', t }); }}
        onSelectFrame={(frameId) => { preview.stop(); dispatch({ type: 'selectFrame', frameId }); }}
        onMoveFrame={(frameId, t) => { preview.stop(); dispatch({ type: 'moveFrame', frameId, t }); }}
      />
      <ActionFramePanel
        state={state}
        dispatch={dispatch}
        props={props}
        liveProps={code.props}
        saving={code.saving}
      />
      {state.error === null ? null : <p className="note bad" data-testid="code-editor-error">{state.error}</p>}
      <div className="btns">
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
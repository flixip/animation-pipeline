// 右栏「音频属性」坞：主轨 / 子轨音频共用；管路径导入（文件树 modal）、音量 / 静音、起点 / 时长 / 源内偏移。
// 不显示视觉变换 / 图层 / 姿态 / 关键帧项。状态与回调在 useAudioInspector，各分区拆成独立组件。
import type { AudioInspectorProps } from './audio-inspector-actions.ts';
import { AudioFilePicker } from './AudioFilePicker.tsx';
import { AudioSourceSection } from './AudioSourceSection.tsx';
import { AudioTimingSection } from './AudioTimingSection.tsx';
import { AudioVolumeSection } from './AudioVolumeSection.tsx';
import { useAudioInspector } from './useAudioInspector.ts';

export type { AudioInspectorProps } from './audio-inspector-actions.ts';

export function AudioInspector(props: AudioInspectorProps) {
  const { scope, block, target, onRemove, onCollapse } = props;
  const ctrl = useAudioInspector(props);
  const scopeLabel = scope === 'main' ? '主轨音频' : '子轨音频';
  return (
    <aside className="clip-side audio-inspector" data-testid="audio-inspector" data-scope={scope}>
      <div className="clip-side-head">
        <span className="clip-side-id" title={block.id}>
          ♪ {block.id}
        </span>
        <span className="clip-side-kind">{scopeLabel}</span>
        {onCollapse === undefined ? null : (
          <button type="button" className="clip-fold-btn clip-side-fold" title="收起右栏" onClick={onCollapse}>
            ›
          </button>
        )}
      </div>

      {ctrl.notice === null ? null : (
        <div
          className={ctrl.notice.kind === 'error' ? 'ci-material-warn' : 'ci-material-warn ci-material-warn-empty'}
          role={ctrl.notice.kind === 'error' ? 'alert' : 'status'}
          data-testid="audio-notice"
        >
          <strong>{ctrl.notice.kind === 'error' ? '音频操作失败' : '音频'}</strong>
          <span>{ctrl.notice.text}</span>
        </div>
      )}

      <AudioSourceSection
        scope={scope}
        block={block}
        target={target}
        end={ctrl.end}
        placeholder={ctrl.placeholder}
        onOpenPicker={() => ctrl.setPickerOpen(true)}
      />
      <AudioVolumeSection
        block={block}
        volume={ctrl.volume}
        startVolume={ctrl.startVolume}
        changeVolume={ctrl.changeVolume}
        finishVolume={ctrl.finishVolume}
        commitPatch={ctrl.commitPatch}
      />
      <AudioTimingSection
        scope={scope}
        block={block}
        placeholder={ctrl.placeholder}
        offsetMax={ctrl.offsetMax}
        previewPatch={ctrl.previewPatch}
        commitPatch={ctrl.commitPatch}
        cancelPreview={ctrl.cancelPreview}
      />

      <button type="button" className="ci-btn ci-danger" data-testid="audio-remove" onClick={onRemove}>
        删除音频块
      </button>

      <AudioFilePicker
        open={ctrl.pickerOpen}
        target={target}
        currentSrc={block.src}
        onPick={ctrl.pick}
        onClose={() => ctrl.setPickerOpen(false)}
      />
    </aside>
  );
}
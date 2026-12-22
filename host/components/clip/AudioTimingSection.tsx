// 音频属性坞「时间与裁切」区：起点 / 时长 / 源内偏移三个 NumField（输入预览 + 防抖落盘一次）。
import type { CoreAudioBlock } from '../../../contract/schema/audio.ts';
import { NumField } from '../../clip/NumField.tsx';
import type { AudioPatch, AudioScope } from '../../clip/audio-base.ts';
import { MIN_DUR } from '../../clip/clip-ops.ts';

export interface AudioTimingSectionProps {
  readonly scope: AudioScope;
  readonly block: CoreAudioBlock;
  readonly placeholder: boolean;
  readonly offsetMax: number | undefined;
  readonly previewPatch: (patch: AudioPatch) => boolean;
  readonly commitPatch: (patch: AudioPatch, note: string) => boolean;
  readonly cancelPreview: () => void;
}

export function AudioTimingSection({
  scope,
  block,
  placeholder,
  offsetMax,
  previewPatch,
  commitPatch,
  cancelPreview,
}: AudioTimingSectionProps) {
  return (
    <section className="ci-sec">
      <div className="ci-sec-title">
        时间与裁切
        <span className="ci-sec-sub">非破坏</span>
        <span
          className="ci-help"
          data-testid="audio-timing-help"
          title="拖块体平移；拖左右端裁切（左端改源内偏移，右端改时长）。子轨拖出片段末尾会自动延长片段。"
          aria-label="音频时间与裁切操作说明"
        >
          ?
        </span>
      </div>
      <div className="audio-num-grid">
        <span className="ci-label">起点</span>
        <NumField
          value={block.at}
          step={0.1}
          min={0}
          label="起点"
          testId="audio-at"
          title={scope === 'main' ? '全片全局秒' : '片段内秒；超出片段末尾会自动延长片段'}
          onPreview={(value) => previewPatch({ at: value })}
          onCommit={(value) => commitPatch({ at: value }, '改音频起点')}
          onCancel={cancelPreview}
        />
        <span className="ci-label">时长</span>
        <NumField
          value={block.dur}
          step={0.1}
          min={MIN_DUR}
          label="时长"
          testId="audio-dur"
          title="音频块占用时长（秒）"
          onPreview={(value) => previewPatch({ dur: value })}
          onCommit={(value) => commitPatch({ dur: value }, '改音频时长')}
          onCancel={cancelPreview}
        />
        <span className="ci-label">源内偏移</span>
        <NumField
          value={block.srcOffset ?? 0}
          step={0.1}
          min={0}
          max={offsetMax}
          disabled={placeholder || block.sourceDur === undefined}
          label="源内偏移"
          testId="audio-offset"
          title="从源音频第几秒开始播放（左端裁切）；空占位不需要填"
          onPreview={(value) => previewPatch({ srcOffset: value })}
          onCommit={(value) => commitPatch({ srcOffset: value }, '改音频源内偏移')}
          onCancel={cancelPreview}
        />
      </div>
    </section>
  );
}
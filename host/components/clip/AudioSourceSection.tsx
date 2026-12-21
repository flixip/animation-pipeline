// 音频属性坞「音频文件」区：空占位提示 / 已导入路径卡片 + 选择/替换按钮 + 源时长与块范围摘要。
import type { CoreAudioBlock } from '../../../contract/schema/audio.ts';
import type { WriterTarget } from '../../store/dispatch.ts';
import { audioFileName, formatSec } from '../../clip/audio-meta.ts';

export interface AudioSourceSectionProps {
  readonly scope: 'main' | 'clip';
  readonly block: CoreAudioBlock;
  readonly target: WriterTarget | null;
  readonly end: number;
  readonly placeholder: boolean;
  readonly onOpenPicker: () => void;
}

export function AudioSourceSection({ scope, block, target, end, placeholder, onOpenPicker }: AudioSourceSectionProps) {
  return (
    <section className="ci-sec">
      <div className="ci-sec-title">音频文件</div>
      {placeholder ? (
        <div className="ci-material-warn ci-material-warn-empty" data-testid="audio-empty-warn">
          <strong>空占位：还没有导入音频</strong>
          <span>先点下面「选择音频…」走工程文件树导入，或上传本地音频；导入后占位时长自动扩到源时长。</span>
        </div>
      ) : (
        <div className="audio-src-card" data-testid="audio-src-card">
          <strong title={block.src}>{audioFileName(block.src)}</strong>
          <span className="audio-src-path" title={block.src}>
            {block.src}
          </span>
        </div>
      )}
      <button
        type="button"
        className="ci-btn audio-pick-btn"
        data-testid="audio-pick-file"
        disabled={target === null}
        onClick={onOpenPicker}
      >
        {placeholder ? '选择音频…' : '替换音频…'}
      </button>
      <p className="ci-note">
        源时长 {block.sourceDur === undefined ? '未探测' : formatSec(block.sourceDur)} · {scope === 'main' ? '全片' : '片段内'}{' '}
        {formatSec(block.at)} → {formatSec(end)}（{formatSec(block.dur)}）
      </p>
    </section>
  );
}
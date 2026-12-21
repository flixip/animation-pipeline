// 时间轴音频块（主轨 / 子轨共用）：暖色块 + 左右裁切手柄 + 未导入占位态。
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { CoreAudioBlock } from '../../../contract/schema/audio.ts';
import { audioFileName } from '../../clip/audio-meta.ts';

export interface AudioBlockViewProps {
  readonly block: CoreAudioBlock;
  readonly left: number;
  readonly width: number;
  readonly selected: boolean;
  readonly dragging?: boolean;
  readonly scope: 'main' | 'clip';
  readonly onBodyDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onLeftDown: (event: ReactPointerEvent<HTMLSpanElement>) => void;
  readonly onRightDown: (event: ReactPointerEvent<HTMLSpanElement>) => void;
}

export function AudioBlockView({
  block,
  left,
  width,
  selected,
  dragging = false,
  scope,
  onBodyDown,
  onLeftDown,
  onRightDown,
}: AudioBlockViewProps) {
  const placeholder = block.src === '';
  const name = placeholder ? '空音频占位' : audioFileName(block.src);
  const volumePct = Math.round((block.volume ?? 1) * 100);
  const status = block.muted ? '静音' : `音量 ${volumePct}%`;
  const offset = block.srcOffset ?? 0;
  const title = placeholder
    ? `空音频占位 ${block.at.toFixed(2)}–${(block.at + block.dur).toFixed(2)}s · 右侧属性坞导入音频路径`
    : `${name} · ${block.at.toFixed(2)}–${(block.at + block.dur).toFixed(2)}s（${block.dur.toFixed(2)}s）· ${status}${offset > 0 ? ` · 源内偏移 ${offset.toFixed(2)}s` : ''}`;
  const showName = width >= 42;
  const showMeta = width >= 128;
  return (
    <div
      className="audio-blk"
      data-testid={scope === 'main' ? 'clip-gtl-audio' : 'clip-tl-audio'}
      data-audio-id={block.id}
      data-imported={placeholder ? '0' : '1'}
      data-selected={selected ? '1' : undefined}
      data-dragging={dragging ? '1' : undefined}
      data-muted={block.muted === true ? '1' : undefined}
      data-at-zero={block.at < 0.001 ? '1' : undefined}
      style={{ left, width }}
      title={title}
      onPointerDown={onBodyDown}
    >
      <span
        className="audio-blk-handle audio-blk-handle-l"
        title="拖动左端裁切（非破坏，调整源内偏移）"
        onPointerDown={onLeftDown}
      />
      <span className="audio-blk-label">
        <span className="audio-blk-note" aria-hidden="true">
          {placeholder ? '?' : '♪'}
        </span>
        {showName ? <span className="audio-blk-name">{name}</span> : null}
      </span>
      {showMeta ? (
        <span className="audio-blk-meta">
          {status} · {block.dur.toFixed(2)}s
        </span>
      ) : null}
      <span
        className="audio-blk-handle audio-blk-handle-r"
        title="拖动右端改时长"
        onPointerDown={onRightDown}
      />
    </div>
  );
}
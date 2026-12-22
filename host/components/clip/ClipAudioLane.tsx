// 片段内轴（子轨）音频行：显示 clip.audio（clip 内绝对秒），暖色音频块与视觉蓝块区分。
// 块超出片段末尾时松手自动延长 clip.duration（与拖视觉块同口径）；拖拽只改 draft，松手提交一次。
import { useRef } from 'react';
import type { CoreAudioBlock } from '../../../contract/schema/audio.ts';
import type { ClipCore } from '../../../contract/schema/clip-core.ts';
import type { AudioGeometry } from '../../clip/audio-base.ts';
import type { AudioDragMode } from '../../clip/audio-lane-drag.ts';
import { patchClipAudio } from '../../clip/audio-edit.ts';
import { clipAudioOf, geometryPatch } from '../../clip/audio-read.ts';
import { useAudioLaneDrag } from '../../clip/useAudioLaneDrag.ts';
import { AudioBlockView } from './AudioBlockView.tsx';

export const CLIP_AUDIO_ROW_H = 36;

export interface ClipAudioLaneProps {
  readonly clip: ClipCore;
  readonly pps: number;
  /** 本段 clip 内的项目拍点（局部秒）：拖音频起点 6px 内吸附拍点。 */
  readonly beatTimes?: readonly number[];
  readonly selectedAudioId: string | null;
  readonly onSelectAudio: (id: string | null) => void;
  readonly onCommit: (next: ClipCore, note: string) => void;
  readonly onError?: (message: string | null) => void;
}

export interface ClipAudioRowProps {
  readonly clip: ClipCore;
  readonly pps: number;
  readonly beatTimes?: readonly number[];
  readonly selectedAudioId: string | null;
  readonly onSelectAudio?: (id: string | null) => void;
  readonly onCommit: (next: ClipCore, note: string) => void;
  readonly onError: (message: string | null) => void;
}

/** ClipTimeline 内的一行接线壳：把可选的 onSelectAudio 归一成 AudioLane 需要的回调。 */
export function ClipAudioRow({ clip, pps, beatTimes = [], selectedAudioId, onSelectAudio, onCommit, onError }: ClipAudioRowProps) {
  return (
    <ClipAudioLane
      clip={clip}
      pps={pps}
      beatTimes={beatTimes}
      selectedAudioId={selectedAudioId}
      onSelectAudio={(id) => onSelectAudio?.(id)}
      onCommit={onCommit}
      onError={onError}
    />
  );
}

export function ClipAudioLane({
  clip,
  pps,
  beatTimes = [],
  selectedAudioId,
  onSelectAudio,
  onCommit,
  onError,
}: ClipAudioLaneProps) {
  const blocks = clipAudioOf(clip);
  const clipRef = useRef(clip);
  clipRef.current = clip;
  const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
  const commit = (block: CoreAudioBlock, mode: AudioDragMode, geometry: AudioGeometry): void => {
    try {
      const next = patchClipAudio(clipRef.current, block.id, geometryPatch(geometry));
      onCommit(next, mode === 'move' ? '移动子轨音频' : '裁切子轨音频');
    } catch (error) {
      onError?.(messageOf(error));
    }
  };
  const reportError = (message: string | null): void => {
    if (message !== null) onError?.(message);
  };
  const { dragView, beginDrag } = useAudioLaneDrag(pps, onSelectAudio, commit, reportError, beatTimes);
  return (
    <div
      className="clip-tl-audio-lane"
      data-testid="clip-tl-audio-lane"
      style={{ height: CLIP_AUDIO_ROW_H }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onSelectAudio(null);
      }}
    >
      <span className="clip-tl-audio-lane-label" aria-hidden="true">
        ♪ 音频
      </span>
      {blocks.length === 0 ? (
        <span
          className="clip-tl-help clip-audio-help"
          data-testid="clip-tl-audio-help"
          title="先点左下固有素材「音频 +」在子轨加 2s 空占位，再在右栏属性坞导入音频；覆盖在主轨上的 BGM 不会在子轨重复显示。"
          aria-label="子轨音频操作说明"
        >
          ?
        </span>
      ) : null}
      {blocks.map((block) => {
        const geometry = dragView?.id === block.id ? dragView.geometry : { at: block.at, dur: block.dur, srcOffset: block.srcOffset ?? 0 };
        return (
          <AudioBlockView
            key={block.id}
            block={block}
            scope="clip"
            left={geometry.at * pps}
            width={Math.max(geometry.dur * pps, 6)}
            selected={selectedAudioId === block.id}
            dragging={dragView?.id === block.id}
            onBodyDown={(event) => beginDrag(event, block, 'move')}
            onLeftDown={(event) => beginDrag(event, block, 'left')}
            onRightDown={(event) => beginDrag(event, block, 'right')}
          />
        );
      })}
    </div>
  );
}
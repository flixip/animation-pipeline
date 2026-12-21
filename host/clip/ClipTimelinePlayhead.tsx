// 片段内轴的播放头竖线与拖拽把手：从 ClipTimeline 的 JSX 搬出，保持 class / data-testid 不变。
import type { PointerEvent as ReactPointerEvent } from 'react';
import { xOf } from './clip-scale.ts';

export interface ClipTimelinePlayheadProps {
  readonly t: number;
  readonly pps: number;
  readonly onSeekDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onSeekMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onSeekUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
}

export function ClipTimelinePlayhead({ t, pps, onSeekDown, onSeekMove, onSeekUp }: ClipTimelinePlayheadProps) {
  return (
    <div className="clip-tl-playhead" data-testid="playhead" style={{ left: xOf(t, pps) }}>
      <span className="clip-tl-knob" />
      <span
        className="clip-tl-playhead-hit"
        onPointerDown={onSeekDown}
        onPointerMove={onSeekMove}
        onPointerUp={onSeekUp}
        onPointerCancel={onSeekUp}
      />
    </div>
  );
}
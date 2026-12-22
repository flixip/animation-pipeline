// 音频块时间轴拖动 / 两端裁切的共用指针会话（主轨与子轨共用）：只算几何并回调，不碰数据与写盘。
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { CoreAudioBlock } from '../../contract/schema/audio.ts';
import type { AudioGeometry } from './audio-base.ts';
import { audioGeometryOf } from './audio-read.ts';
import { moveAudioGeometry, resizeAudioGeometry } from './audio-geometry.ts';
import { snapAudioStart } from './audio-beat.ts';

export type AudioDragMode = 'move' | 'left' | 'right';

export interface AudioDragHooks {
  readonly pps: number;
  /** 拍点（主轨 = 全局秒，子轨 = clip 内局部秒）；给定时拖块身 / 左裁切在 6px 内吸附起点。 */
  readonly beats?: readonly number[];
  readonly snapPx?: number;
  readonly onSelect: () => void;
  readonly onMove: (geometry: AudioGeometry) => void;
  readonly onCommit: (mode: AudioDragMode, geometry: AudioGeometry) => void;
  readonly onDone: () => void;
  readonly onError: (message: string | null) => void;
}

/** 拖块身 / 左端改起点时：把原始位移换成吸附到最近拍点后的位移（右端只改时长，不吸起点）。 */
function snappedDelta(start: AudioGeometry, mode: AudioDragMode, delta: number, hooks: AudioDragHooks): number {
  if (mode === 'right' || hooks.beats === undefined || hooks.beats.length === 0) return delta;
  const rawAt = Math.max(0, start.at + delta);
  const snapped = snapAudioStart(rawAt, hooks.beats, hooks.pps, hooks.snapPx);
  return snapped === null ? delta : snapped - start.at;
}

export interface AudioDragSession {
  cleanup(): void;
}

const sameGeometry = (a: AudioGeometry, b: AudioGeometry): boolean =>
  Math.abs(a.at - b.at) <= 1e-6 && Math.abs(a.dur - b.dur) <= 1e-6 && Math.abs(a.srcOffset - b.srcOffset) <= 1e-6;

export function beginAudioDrag(
  event: ReactPointerEvent<HTMLElement>,
  block: CoreAudioBlock,
  mode: AudioDragMode,
  hooks: AudioDragHooks,
): AudioDragSession | null {
  if (event.button !== 0) return null;
  event.preventDefault();
  event.stopPropagation();
  hooks.onSelect();
  hooks.onError(null);
  const start = audioGeometryOf(block);
  const startX = event.clientX;
  let current = start;
  let moved = false;
  const move = (ev: PointerEvent): void => {
    const dx = ev.clientX - startX;
    if (!moved && Math.abs(dx) < 2) return;
    moved = true;
    const delta = snappedDelta(start, mode, dx / Math.max(hooks.pps, 1e-6), hooks);
    current = mode === 'move' ? moveAudioGeometry(start, delta) : resizeAudioGeometry(block, start, mode, delta);
    hooks.onMove(current);
  };
  const finish = (commit: boolean): void => {
    cleanup();
    hooks.onDone();
    if (!commit || !moved || sameGeometry(start, current)) return;
    hooks.onCommit(mode, current);
  };
  const up = (): void => finish(true);
  const cancel = (): void => finish(false);
  const key = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    finish(false);
  };
  const cleanup = (): void => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key);
  return { cleanup };
}
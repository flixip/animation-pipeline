// 音频块拖动 / 非破坏裁切的几何纯函数（只算几何，不改数据）。
import type { CoreAudioBlock } from '../../contract/schema/audio.ts';
import type { AudioGeometry } from './audio-base.ts';
import { MIN_DUR } from '../app/core-edit.ts';
import { roundT } from './clip-ops.ts';
import { clamp } from './clip-scale.ts';

/** 拖动块体：整体平移，at 不能为负。 */
export function moveAudioGeometry(start: AudioGeometry, delta: number): AudioGeometry {
  return { ...start, at: roundT(Math.max(0, start.at + delta)) };
}

/**
 * 拖端点（非破坏裁切）：左端保持右边界不动、srcOffset 随起点同步移动（不能倒回源音频 0 之前）；
 * 右端保持左边界不动；已导入且知道源时长时，右端最长到源音频播完为止。
 */
export function resizeAudioGeometry(
  block: CoreAudioBlock,
  start: AudioGeometry,
  edge: 'left' | 'right',
  delta: number,
): AudioGeometry {
  const end = start.at + start.dur;
  if (edge === 'right') {
    let dur = Math.max(MIN_DUR, start.dur + delta);
    if (block.src !== '' && block.sourceDur !== undefined) {
      dur = Math.min(dur, Math.max(MIN_DUR, block.sourceDur - start.srcOffset));
    }
    return { ...start, dur: roundT(dur) };
  }
  let at = Math.max(0, start.at + delta);
  if (block.src !== '') at = Math.max(at, start.at - start.srcOffset);
  at = Math.min(at, end - MIN_DUR);
  let srcOffset = block.src === '' ? 0 : start.srcOffset + (at - start.at);
  if (block.src !== '' && block.sourceDur !== undefined) {
    srcOffset = clamp(srcOffset, 0, Math.max(0, block.sourceDur - MIN_DUR));
  }
  srcOffset = Math.max(0, srcOffset);
  return { at: roundT(at), dur: roundT(end - at), srcOffset: roundT(srcOffset) };
}
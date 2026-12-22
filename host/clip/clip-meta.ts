// 片段时长口径（纯函数）：有效内容时长 = 最后一个存在块的 at + dur；可缩短下限 = 数据不越界的最小时长。
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import { cameraKeyTimes } from '../../runtime/camera.ts';
import { MIN_DUR } from '../app/core-edit.ts';
import { round4 } from './clip-ops.ts';

export interface ClipMeta {
  readonly duration: number;
  readonly transitionIn?: ClipCore['transitionIn'];
  readonly missing?: boolean;
  /** 有效内容结束秒：最后一个存在块的 at + dur（没实例为 0）。 */
  readonly contentEnd?: number;
  /** 可缩短下限：存在块、子轨音频、镜头关键帧、出口渐出都不越界的最小时长。 */
  readonly minDur?: number;
}

/** clip 内的有效时长：最后一个存在块结束时刻（clip 内秒）。 */
export function clipEffectiveEnd(clip: ClipCore): number {
  let end = 0;
  for (const instance of clip.instances) {
    end = Math.max(end, instance.existence.at + instance.existence.dur);
  }
  return round4(end);
}

/** clip 能缩到的最小时长：有效时长之外还兜住子轨音频、镜头关键帧与出口渐出。 */
export function clipMinDuration(clip: ClipCore): number {
  let min = Math.max(MIN_DUR, clipEffectiveEnd(clip));
  for (const block of clip.audio ?? []) min = Math.max(min, block.at + block.dur);
  const lastCam = cameraKeyTimes(clip).at(-1);
  if (lastCam !== undefined) min = Math.max(min, lastCam);
  if (clip.exit.kind === 'fade') min = Math.max(min, clip.exit.dur);
  return round4(min);
}

/** 主轴缓存用的每段元信息（时长 / 转场 / 有效时长 / 最小可缩短时长）。 */
export function clipMetaOf(clip: ClipCore): ClipMeta {
  const base = { duration: clip.duration, contentEnd: clipEffectiveEnd(clip), minDur: clipMinDuration(clip) };
  return clip.transitionIn === undefined ? base : { ...base, transitionIn: clip.transitionIn };
}

export function sameClipMeta(a: ClipMeta, b: ClipMeta): boolean {
  return (
    a.duration === b.duration &&
    a.missing === b.missing &&
    a.contentEnd === b.contentEnd &&
    a.minDur === b.minDur &&
    a.transitionIn?.kind === b.transitionIn?.kind &&
    a.transitionIn?.dur === b.transitionIn?.dur
  );
}

export interface TrimResult {
  readonly duration: number;
  /** 指针要求比最小可缩短时长还短：已夹在下限并应提示。 */
  readonly clamped: boolean;
}

/** 主轴拖右缘的时长换算：秒数保留 3 位小数，低于下限夹到下限并标记 clamped。 */
export function trimClipDuration(startDur: number, deltaSec: number, minDur: number): TrimResult {
  const raw = Math.round((startDur + deltaSec) * 1000) / 1000;
  if (raw < minDur - 1e-9) return { duration: floorMin(minDur), clamped: true };
  return { duration: raw, clamped: false };
}

const floorMin = (minDur: number): number => Math.round(minDur * 1000) / 1000;
// 片段内「选中关键帧 / 镜头帧 → 最近拍点」的一键对齐：纯函数，不碰 DOM，结果仍由 ClipShell 走 session.commit 写盘。
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import { nearestBeat } from '../../runtime/beat.ts';
import { CoreEditError, moveCoreCameraKey, moveCorePoseKey } from '../app/core-edit.ts';

export interface BeatAlignResult {
  readonly clip: ClipCore;
  /** 对齐后的时刻：姿态关键帧 = 相对实例存在起点的局部秒；镜头帧 = clip 内绝对秒。 */
  readonly keyT: number;
  /** 吸到的拍点（clip 内绝对秒）。 */
  readonly beat: number;
  /** 对齐前距拍点的有符号偏差（秒）；已对齐 = 0。 */
  readonly deltaBefore: number;
}

function nearOrThrow(at: number, beats: readonly number[], label: string): { beat: number; delta: number } {
  if (beats.length === 0) throw new CoreEditError(`${label}：当前片段范围内没有拍点`);
  const near = nearestBeat(at, beats);
  if (near === null) throw new CoreEditError(`${label}：当前片段范围内没有拍点`);
  return near;
}

/** 把某实例的某颗姿态关键帧对齐到最近拍点（限定在实例存在区间内），叠到已有帧上时由 moveCorePoseKey 拒绝。 */
export function alignPoseKeyToBeat(
  clip: ClipCore,
  instanceId: string,
  keyT: number,
  clipBeats: readonly number[],
): BeatAlignResult {
  const instance = clip.instances.find((item) => item.id === instanceId);
  if (instance === undefined) throw new CoreEditError(`找不到实例「${instanceId}」`);
  const { at, dur } = instance.existence;
  const inRange = clipBeats.filter((beat) => beat >= at - 1e-6 && beat <= at + dur + 1e-6);
  const near = nearOrThrow(at + keyT, inRange, '关键帧对齐拍点');
  const localT = Math.round(Math.min(Math.max(near.beat - at, 0), dur) * 1e4) / 1e4;
  if (Math.abs(localT - keyT) <= 1e-6) {
    return { clip, keyT, beat: near.beat, deltaBefore: 0 };
  }
  const next = moveCorePoseKey(clip, instanceId, keyT, localT);
  return { clip: next, keyT: localT, beat: near.beat, deltaBefore: near.delta };
}

/** 把某颗镜头关键帧对齐到最近拍点（限定在 clip 时长内；撞别的镜头帧 / 越界由 moveCoreCameraKey 拒绝）。 */
export function alignCameraKeyToBeat(clip: ClipCore, keyT: number, clipBeats: readonly number[]): BeatAlignResult {
  const inRange = clipBeats.filter((beat) => beat >= -1e-6 && beat <= clip.duration + 1e-6);
  const near = nearOrThrow(keyT, inRange, '镜头帧对齐拍点');
  const target = Math.round(Math.min(Math.max(near.beat, 0), clip.duration) * 1e4) / 1e4;
  if (Math.abs(target - keyT) <= 1e-6) {
    return { clip, keyT, beat: near.beat, deltaBefore: 0 };
  }
  const next = moveCoreCameraKey(clip, keyT, target);
  return { clip: next, keyT: target, beat: near.beat, deltaBefore: near.delta };
}
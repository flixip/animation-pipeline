// 基础 / 骨姿态两条运动线是「同一套全局帧」的投影：
// 帧时刻统一来自 coreKeyTimes（基础 + 骨姿态 + 动作起止 + 块外手动属性键），三条线共用；
// 每条线只负责判断相邻两帧之间自己通道有没有变化，变化才画段 + 段端点圆点（不按通道另造帧）。
import type { ClipInstance, CoreEase, CoreTrack } from './schema/clip-core.ts';
import { coreKeyTimes } from './core-motion.ts';

const T_EPS = 1e-6;

export interface MotionLaneSegment {
  readonly from: number;
  readonly to: number;
  readonly hold: boolean;
}

export interface MotionLaneData {
  /** 全局帧时刻（升序去重）；三条线共享同一套。 */
  readonly times: number[];
  /** 相邻全局帧之间本线通道确实在动（或保持）的过渡段。 */
  readonly segments: MotionLaneSegment[];
}

const clamp01 = (p: number): number => Math.min(1, Math.max(0, p));
const eased = (ease: CoreEase | undefined, p: number): number => {
  const x = clamp01(p);
  if (ease === 'hold') return 0;
  if (ease === 'inOut') return x * x * (3 - 2 * x);
  return x;
};

const shortestDelta = (from: number, to: number): number => {
  const diff = to - from;
  const wrapped = ((((diff + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 && diff > 0 ? 180 : wrapped;
};

const sample = (track: CoreTrack | undefined, fallback: number, t: number, angle: boolean): number => {
  if (track === undefined || track.length === 0) return fallback;
  const first = track[0]!;
  const last = track[track.length - 1]!;
  if (t <= first.t) return first.v;
  if (t >= last.t) return last.v;
  for (let i = 0; i < track.length - 1; i += 1) {
    const from = track[i]!;
    const to = track[i + 1]!;
    if (t < from.t || t >= to.t) continue;
    const p = eased(from.ease, (t - from.t) / (to.t - from.t));
    return angle ? from.v + shortestDelta(from.v, to.v) * p : from.v + (to.v - from.v) * p;
  }
  return last.v;
};

/** 某通道在 [a,b] 是否被一个 ease:'hold' 的键罩住（此时即使值暂时没变，也算保持段）。 */
const holdGoverns = (track: CoreTrack | undefined, a: number, b: number): boolean => {
  if (track === undefined) return false;
  for (let i = 0; i < track.length - 1; i += 1) {
    const from = track[i]!;
    const to = track[i + 1]!;
    if (from.t <= a + T_EPS && to.t >= b - T_EPS && from.ease === 'hold') return true;
  }
  return false;
};

interface LaneChannel {
  readonly track: CoreTrack;
  readonly valueAt: (t: number) => number;
}

const projectedLane = (instance: ClipInstance, channels: readonly LaneChannel[]): MotionLaneData => {
  const times = coreKeyTimes(instance);
  if (channels.length === 0) return { times: [], segments: [] };
  const segments: MotionLaneSegment[] = [];
  for (let i = 0; i < times.length - 1; i += 1) {
    const a = times[i]!;
    const b = times[i + 1]!;
    let active = false;
    let allHold = true;
    for (const channel of channels) {
      const moving = Math.abs(channel.valueAt(b) - channel.valueAt(a)) > T_EPS;
      const hold = holdGoverns(channel.track, a, b);
      if (!moving && !hold) continue;
      active = true;
      if (!hold) allHold = false;
    }
    if (active) segments.push({ from: a, to: b, hold: allHold });
  }
  return { times, segments };
};

/** 基础变换线（x / y / rot / scale）在全局帧上的投影。 */
export function baseMotionLane(instance: ClipInstance): MotionLaneData {
  const base = instance.motion?.base;
  if (base === undefined) return { times: [], segments: [] };
  const initial = instance.placement;
  const channels: LaneChannel[] = [];
  const add = (track: CoreTrack | undefined, fallback: number, angle: boolean): void => {
    if (track !== undefined) channels.push({ track, valueAt: (t) => sample(track, fallback, t, angle) });
  };
  add(base.x, initial.x, false);
  add(base.y, initial.y, false);
  add(base.rot, initial.rot, true);
  add(base.scale, initial.scale, false);
  return projectedLane(instance, channels);
}

/** 骨姿态线（各骨轨迹）在全局帧上的投影。 */
export function boneMotionLane(instance: ClipInstance): MotionLaneData {
  const bones = instance.motion?.bones;
  if (bones === undefined) return { times: [], segments: [] };
  const channels: LaneChannel[] = [];
  for (const id of Object.keys(bones).sort()) {
    const track = bones[id];
    if (!Array.isArray(track)) continue;
    const fallback = instance.pose?.[id] ?? 0;
    channels.push({ track, valueAt: (t) => sample(track, fallback, t, true) });
  }
  return projectedLane(instance, channels);
}
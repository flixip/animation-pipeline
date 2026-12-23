// 时间轴拖拽的纯运算（不碰 DOM）：把「拖了多远（秒）」换成一次编辑结果。
//
// 抽出来的目的：拖左缘时"哪头钉住"、夹取边界、拖 ♦ 的吸附与撞已有帧，全部能被单测直接钉住；
// ClipTimeline 只负责把指针位移换成 deltaSec，再调这里、把结果交给 onPreview / onCommit。
//
// 节拍吸附（可选）：传入 clip 内拍点列表与当前 pps，关键帧 / 存在块左右缘在 6px 内吸到最近拍点；
// 吸附只在拖动过程生效，落盘后就是普通数值（不产生持久约束）。
import type { ClipCore, ClipInstance } from '../../contract/schema/clip-core.ts';
import { snapTimeToBeat } from '../../runtime/beat.ts';
import { MIN_DUR, moveCorePoseKey, patchCoreExistence } from '../app/core-edit.ts';
import { round4, roundT } from './clip-ops.ts';
import { laneBounds } from './clip-lanes.ts';
import { clamp, ticksOf } from './clip-scale.ts';

/** 把片段时长撑到至少 `end`（只延长不缩；拖过片尾时和「添加素材自动延长」同口径）。 */
const widenTo = (clip: ClipCore, end: number, round = roundT): ClipCore => {
  const duration = round(Math.max(clip.duration, end));
  return duration === clip.duration ? clip : { ...clip, duration };
};

export interface TimeSnapContext {
  /** 当前 clip 内的拍点（clip 绝对秒）。 */
  readonly beats: readonly number[];
  readonly pps: number;
  readonly snapPx?: number;
}

function snapSeconds(raw: number, context: TimeSnapContext | undefined): number | null {
  if (context === undefined || context.beats.length === 0 || !(context.pps > 0)) return null;
  const tolerance = (context.snapPx ?? KEY_SNAP_PX) / context.pps;
  return snapTimeToBeat(raw, context.beats, tolerance);
}

/**
 * 拖块身：整段存在平移。最左夹在 0；往右拖过片尾**自动把 clip.duration 撑长**，不夹死、
 * 不悄悄写同值——块跟着指针走，尺子跟着变长。
 * 有拍点时左右缘任一贴近拍点都可吸附（取更近的一缘）。
 */
export function dragExistenceMove(
  clip: ClipCore,
  instance: ClipInstance,
  deltaSec: number,
  snap?: TimeSnapContext,
): ClipCore {
  const round = snap !== undefined && snap.beats.length > 0 ? round4 : roundT;
  const dur = instance.existence.dur;
  const rawAt = Math.max(0, instance.existence.at + deltaSec);
  let at = rawAt;
  if (snap !== undefined) {
    const leftBeat = snapSeconds(rawAt, snap);
    const rightBeat = snapSeconds(rawAt + dur, snap);
    const candidates: number[] = [];
    if (leftBeat !== null) candidates.push(leftBeat);
    if (rightBeat !== null) candidates.push(rightBeat - dur);
    if (candidates.length > 0) {
      candidates.sort((a, b) => Math.abs(a - rawAt) - Math.abs(b - rawAt));
      at = candidates[0]!;
    }
  }
  at = round(at);
  const bounds = laneBounds(clip, instance);
  if (bounds !== null) {
    const maxAt = bounds.nextAt === Infinity ? Infinity : Math.max(bounds.minAt, bounds.nextAt - dur);
    at = Math.min(Math.max(at, bounds.minAt), maxAt);
    at = round(at);
  }
  const widened = widenTo(clip, round(at + dur), round);
  return patchCoreExistence(widened, instance.id, { at });
}

/** 拖左缘：出生时刻变、消失时刻（右端）钉住，存在时长随动；夹在同轨左邻末端到右端 - MIN_DUR。 */
export function dragExistenceLeft(
  clip: ClipCore,
  instance: ClipInstance,
  deltaSec: number,
  snap?: TimeSnapContext,
): ClipCore {
  const round = snap !== undefined && snap.beats.length > 0 ? round4 : roundT;
  const end = instance.existence.at + instance.existence.dur;
  const bounds = laneBounds(clip, instance);
  const minAt = Math.max(0, bounds?.minAt ?? 0);
  const maxAt = Math.max(minAt, end - MIN_DUR);
  let at = instance.existence.at + deltaSec;
  const beat = snapSeconds(at, snap);
  if (beat !== null) at = beat;
  at = clamp(round(at), round(minAt), round(maxAt));
  return patchCoreExistence(clip, instance.id, { at, dur: round(end - at) });
}

/** 拖右缘：只改存在时长（最短 MIN_DUR）；同轨右邻处夹住，拖过片尾自动延长 clip.duration。 */
export function dragExistenceRight(
  clip: ClipCore,
  instance: ClipInstance,
  deltaSec: number,
  snap?: TimeSnapContext,
): ClipCore {
  const round = snap !== undefined && snap.beats.length > 0 ? round4 : roundT;
  const bounds = laneBounds(clip, instance);
  let end = instance.existence.at + instance.existence.dur + deltaSec;
  const beat = snapSeconds(end, snap);
  if (beat !== null) end = beat;
  let dur = Math.max(MIN_DUR, round(end - instance.existence.at));
  if (bounds !== null && bounds.nextAt !== Infinity) {
    const maxDur = Math.max(MIN_DUR, bounds.nextAt - instance.existence.at);
    dur = Math.min(dur, round(maxDur));
  }
  const widened = widenTo(clip, round(instance.existence.at + dur), round);
  return patchCoreExistence(widened, instance.id, { dur });
}

/** 拖 ♦ / 拍点的吸附半径（像素）：比这更近就吸上去。 */
export const KEY_SNAP_PX = 6;

/**
 * 拖关键帧时能吸上去的候选时刻（存在块的局部秒）：块两端 0 / dur、以及标尺刻度落进块内的时刻。
 *
 * 不把"别的关键帧"当吸附目标：关键帧可以跨过别的帧，但落在别的帧同一时刻会叠帧被拒；
 * 拒绝交给 moveCorePoseKey / moveFrame 抛出来当提示，而不是把两帧悄悄叠成一个。
 */
export function keySnapTargets(
  at: number,
  dur: number,
  duration: number,
  tickStep: number,
  from = 0,
  to = duration,
): number[] {
  const out: number[] = [0, dur];
  for (const tick of ticksOf(duration, tickStep, from, to)) {
    const local = roundT(tick - at);
    if (local > 0 && local < dur) out.push(local);
  }
  return out;
}

/** 把毛估的局部时刻吸到最近的候选（像素距离 ≤ snapPx）；没吸上原样返回（已由调用方夹在 [0, dur]）。 */
export function snapKeyTime(rawT: number, targets: readonly number[], pps: number, snapPx = KEY_SNAP_PX): number {
  let best: number | null = null;
  let bestPx = snapPx + 1e-9;
  for (const target of targets) {
    const px = Math.abs(target - rawT) * pps;
    if (px < bestPx) {
      bestPx = px;
      best = target;
    }
  }
  return best === null ? rawT : best;
}

/** 拖 ♦ 一步的纯运算：位移 → 夹在存在区间 → 吸附。返回新的局部时刻。 */
export function dragKeyTarget(
  clip: ClipCore,
  instance: ClipInstance,
  keyFrom: number,
  deltaSec: number,
  pps: number,
  tickStep: number,
  snapPx = KEY_SNAP_PX,
  clipBeats: readonly number[] = [],
): number {
  const dur = instance.existence.dur;
  const round = clipBeats.length > 0 ? round4 : roundT;
  const raw = clamp(round(keyFrom + deltaSec), 0, dur);
  const center = instance.existence.at + raw;
  const radius = snapPx / pps + 0.001;
  const targets = keySnapTargets(instance.existence.at, dur, clip.duration, tickStep, center - radius, center + radius);
  for (const beat of clipBeats) {
    const local = round4(beat - instance.existence.at);
    if (local >= 0 && local <= dur) targets.push(local);
  }
  return snapKeyTime(raw, targets, pps, snapPx);
}

/**
 * 把局部时刻 from 的关键帧挪到 to（timeline 拖 ♦ 的落盘步骤）。
 *
 * `clip` 传当前（可能是上一帧预览过的）clip，`keyNow` 是这帧预览里关键帧当前所在的位置；
 * 可以跨过其他帧；落到已有帧同一时刻 / 越界 / 动作起止互跨时 moveFrame 抛 CoreEditError，由调用方接住当提示，不写半截状态。
 */
export function dragKeyTo(clip: ClipCore, instanceId: string, keyNow: number, to: number): ClipCore {
  return moveCorePoseKey(clip, instanceId, keyNow, to);
}
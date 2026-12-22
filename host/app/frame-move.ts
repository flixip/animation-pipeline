// 统一帧的「移动 / 删除」操作（实例级纯函数）。
//
// 普通帧：该时刻全部状态（base/骨/属性）整体搬到新时刻，动作起止帧保持另一端固定、按比例伸缩动作区间。
// 锁帧：与拖动帧通过 frameLocks 连通的整组帧一起平移，组内间隔固定；撞邻帧 / 越界给出明确错误。
import type {
  ClipInstance,
  CoreMotion,
  CoreTrack,
  TrackKey,
} from '../../contract/schema/clip-core.ts';
import type { CoreActionBlock } from '../../contract/schema/clip-action-block.ts';
import { CORE_BASE_CHANNELS, coreKeyTimes } from '../../contract/core-motion.ts';
import { CoreEditError, T_EPS, finite, round4 } from './core-errors.ts';
import { cleanMotionOf } from './core-frames.ts';
import { frameLockCluster, removeFrameLocksAt, shiftFrameLocks } from './core-frame-locks.ts';

const near = (a: number, b: number): boolean => Math.abs(a - b) <= T_EPS;

interface FrameMove {
  readonly from: number;
  readonly to: number;
}

interface BlockChange {
  readonly block: CoreActionBlock;
  readonly newAt: number;
  readonly newDur: number;
}

const mapActionProps = (
  instance: ClipInstance,
  changes: readonly BlockChange[],
  moves: readonly FrameMove[],
): Record<string, CoreTrack> => {
  const propTracks: Record<string, CoreTrack> = { ...(instance.propTracks ?? {}) };
  const handled = new Set<string>();
  for (const change of changes) {
    for (const prop of change.block.writes) handled.add(prop);
  }
  for (const prop of Array.from(handled)) {
    const track = propTracks[prop];
    if (track === undefined) continue;
    const propChanges = changes.filter((change) => change.block.writes.includes(prop));
    const mapped: TrackKey[] = track.map((key) => {
      let target: number | undefined;
      for (const change of propChanges) {
        const oldEnd = change.block.at + change.block.dur;
        if (key.t < change.block.at - T_EPS || key.t > oldEnd + T_EPS) continue;
        const rel = (key.t - change.block.at) / Math.max(change.block.dur, T_EPS);
        const at = round4(change.newAt + rel * change.newDur);
        if (target !== undefined && !near(target, at)) {
          throw new CoreEditError(`拖拽后属性 ${prop} 的动作区间映射冲突（${target}s / ${at}s）`);
        }
        target = at;
      }
      if (target === undefined) {
        const move = moves.find((item) => near(item.from, key.t));
        if (move !== undefined) target = move.to;
      }
      return target === undefined ? { ...key } : { ...key, t: target };
    });
    mapped.sort((a, b) => a.t - b.t);
    for (let i = 1; i < mapped.length; i += 1) {
      if (near(mapped[i - 1]!.t, mapped[i]!.t)) {
        throw new CoreEditError(`拖拽后属性 ${prop} 在 ${mapped[i]!.t}s 撞成两颗关键帧`);
      }
    }
    propTracks[prop] = mapped;
  }
  return propTracks;
};

const movePlainProps = (
  propTracks: Record<string, CoreTrack>,
  changes: readonly BlockChange[],
  moves: readonly FrameMove[],
): void => {
  const handled = new Set(changes.flatMap((change) => change.block.writes));
  for (const [prop, track] of Object.entries(propTracks)) {
    if (handled.has(prop)) continue;
    let changed = false;
    const mapped = track.map((key) => {
      const move = moves.find((item) => near(item.from, key.t));
      if (move === undefined) return key;
      changed = true;
      return { ...key, t: move.to };
    });
    if (!changed) continue;
    for (const move of moves) {
      const collision = track.some(
        (key) => !moves.some((item) => near(item.from, key.t)) && near(key.t, move.to),
      );
      if (collision) throw new CoreEditError(`拖动后在 ${prop} 的 ${move.to}s 已有属性关键帧`);
    }
    propTracks[prop] = mapped.sort((a, b) => a.t - b.t);
  }
};

const moveMotionKeys = (motion: CoreMotion | undefined, moves: readonly FrameMove[]): CoreMotion | undefined => {
  if (motion === undefined) return undefined;
  let moved = false;
  const moveTrack = (track: CoreTrack): CoreTrack => {
    let changed = false;
    const next = track.map((key) => {
      const move = moves.find((item) => near(item.from, key.t));
      if (move === undefined) return key;
      changed = true;
      moved = true;
      return { ...key, t: move.to };
    });
    return changed ? next.sort((a, b) => a.t - b.t) : track;
  };
  const base = motion.base === undefined ? undefined : { ...motion.base };
  if (base !== undefined) {
    for (const channel of CORE_BASE_CHANNELS) {
      const track = base[channel];
      if (track !== undefined) base[channel] = moveTrack(track);
    }
  }
  const bones = motion.bones === undefined ? undefined : { ...motion.bones };
  if (bones !== undefined) {
    for (const id of Object.keys(bones)) {
      const track = bones[id];
      if (track !== undefined) bones[id] = moveTrack(track);
    }
  }
  if (!moved) return motion;
  return cleanMotionOf({
    ...(base === undefined ? {} : { base }),
    ...(bones === undefined ? {} : { bones }),
  });
};

/** 把局部时刻 from 这一整帧拖到 to；锁帧组一起平移且间隔固定，不能越过相邻帧。 */
export function moveFrame(instance: ClipInstance, fromInput: number, toInput: number): ClipInstance {
  const from = round4(finite(fromInput, '原关键帧时间'));
  const toRaw = finite(toInput, '目标关键帧时间');
  const dur = instance.existence.dur;
  if (toRaw < -T_EPS || toRaw > dur + T_EPS) {
    throw new CoreEditError(`关键帧时间 ${toInput}s 不在实例 "${instance.id}" 的存在区间 [0, ${dur}] 内（关键帧相对出生时刻计）`);
  }
  const to = round4(Math.min(Math.max(toRaw, 0), dur));
  if (near(from, to)) return instance;
  const frames = coreKeyTimes(instance);
  if (!frames.some((time) => near(time, from))) {
    throw new CoreEditError(`实例 "${instance.id}" 在 t=${from}s 没有关键帧`);
  }
  const cluster = frameLockCluster(instance, from);
  const delta = round4(to - from);
  const moves: FrameMove[] = cluster.map((old) => ({ from: old, to: round4(old + delta) }));
  for (const move of moves) {
    if (move.to < -T_EPS || move.to > dur + T_EPS) {
      throw new CoreEditError(`锁帧组整体移动会超出实例存在区间 [0, ${dur}]（目标 ${move.to}s）`);
    }
  }
  const others = frames.filter((time) => !cluster.some((moved) => near(moved, time)));
  for (const move of moves) {
    const prev = others.filter((time) => time < move.from).at(-1);
    const next = others.find((time) => time > move.from);
    if (prev !== undefined && move.to <= prev + T_EPS) {
      throw new CoreEditError(`关键帧不能越过前一个关键帧（目标 ${move.to}s 撞到 ${prev}s）`);
    }
    if (next !== undefined && move.to >= next - T_EPS) {
      throw new CoreEditError(`关键帧不能越过下一个关键帧（目标 ${move.to}s 撞到 ${next}s）`);
    }
  }

  const changes: BlockChange[] = [];
  for (const block of instance.actionBlocks ?? []) {
    const startMove = moves.find((move) => near(move.from, block.at));
    const endMove = moves.find((move) => near(move.from, block.at + block.dur));
    if (startMove === undefined && endMove === undefined) continue;
    const newAt = round4(startMove === undefined ? block.at : startMove.to);
    const newEnd = round4(endMove === undefined ? block.at + block.dur : endMove.to);
    const newDur = round4(newEnd - newAt);
    const durChanged = !near(newDur, block.dur);
    if (block.lockDur === true && durChanged) {
      throw new CoreEditError(`动作「${block.label}」锁定了时长：不能拖它的起止帧改时长`);
    }
    if (!(newDur > T_EPS)) throw new CoreEditError(`动作「${block.label}」起止帧不能拖到另一边（时长必须大于 0）`);
    changes.push({ block, newAt, newDur });
  }

  const propTracks = mapActionProps(instance, changes, moves);
  movePlainProps(propTracks, changes, moves);
  let nextMotion = moveMotionKeys(instance.motion, moves);
  if (nextMotion === undefined && instance.motion !== undefined) nextMotion = instance.motion;

  const actionBlocks = (instance.actionBlocks ?? []).map((block) => {
    const change = changes.find((item) => item.block.id === block.id);
    return change === undefined ? block : { ...block, at: change.newAt, dur: change.newDur };
  });
  const frameLocks = shiftFrameLocks(instance.frameLocks, cluster, delta);
  const hasProps = Object.keys(propTracks).length > 0;
  const next: ClipInstance = {
    ...instance,
    ...(nextMotion === undefined ? {} : { motion: nextMotion }),
    ...(hasProps ? { propTracks } : {}),
    ...(actionBlocks.length > 0 ? { actionBlocks } : {}),
  };
  if (frameLocks === undefined) delete (next as { frameLocks?: typeof frameLocks }).frameLocks;
  else (next as { frameLocks?: typeof frameLocks }).frameLocks = frameLocks;
  return next;
}

const removeKeysAt = (track: CoreTrack, t: number): { track: CoreTrack; removed: boolean } => {
  const next = track.filter((key) => !near(key.t, t));
  return { track: next, removed: next.length !== track.length };
};

/** 删掉局部时刻 t 这一整帧的全部状态；若它是动作起止帧，则连带删掉该动作块及其区间内烘焙键。 */
export function removeFrame(instance: ClipInstance, tInput: number): ClipInstance {
  const t = round4(finite(tInput, '关键帧时间'));
  if (!coreKeyTimes(instance).some((time) => near(time, t))) {
    throw new CoreEditError(`实例 "${instance.id}" 在 t=${t}s 没有关键帧`);
  }
  const blocks = instance.actionBlocks ?? [];
  const boundary = blocks.filter((block) => near(block.at, t) || near(block.at + block.dur, t));
  let removed = boundary.length > 0;
  const propTracks: Record<string, CoreTrack> = { ...(instance.propTracks ?? {}) };
  for (const block of boundary) {
    for (const prop of block.writes) {
      const track = propTracks[prop];
      if (track === undefined) continue;
      const kept = track.filter((key) => key.t < block.at - T_EPS || key.t > block.at + block.dur + T_EPS);
      if (kept.length === 0) delete propTracks[prop];
      else propTracks[prop] = kept;
      removed = true;
    }
  }
  for (const prop of Object.keys(propTracks)) {
    const result = removeKeysAt(propTracks[prop] ?? [], t);
    if (result.removed) {
      removed = true;
      if (result.track.length === 0) delete propTracks[prop];
      else propTracks[prop] = result.track;
    }
  }
  const oldMotion = instance.motion;
  let nextMotion = oldMotion;
  if (oldMotion !== undefined) {
    let changed = false;
    const base = oldMotion.base === undefined ? undefined : { ...oldMotion.base };
    if (base !== undefined) {
      for (const channel of CORE_BASE_CHANNELS) {
        const track = base[channel];
        if (track === undefined) continue;
        const result = removeKeysAt(track, t);
        if (result.removed) changed = true;
        base[channel] = result.track;
      }
    }
    const bones = oldMotion.bones === undefined ? undefined : { ...oldMotion.bones };
    if (bones !== undefined) {
      for (const id of Object.keys(bones)) {
        const track = bones[id];
        if (track === undefined) continue;
        const result = removeKeysAt(track, t);
        if (result.removed) changed = true;
        bones[id] = result.track;
      }
    }
    if (changed) {
      removed = true;
      nextMotion = cleanMotionOf({
        ...(base === undefined ? {} : { base }),
        ...(bones === undefined ? {} : { bones }),
      });
    }
  }
  if (!removed) throw new CoreEditError(`实例 "${instance.id}" 在 t=${t}s 没有可删的关键帧`);
  const nextBlocks = blocks.filter((block) => !boundary.some((item) => item.id === block.id));
  const nextLocks = removeFrameLocksAt(instance.frameLocks, [t]);
  const hasProps = Object.keys(propTracks).length > 0;
  const next: ClipInstance = { ...instance };
  if (nextMotion === undefined) delete (next as { motion?: CoreMotion }).motion;
  else (next as { motion?: CoreMotion }).motion = nextMotion;
  if (hasProps) (next as { propTracks?: Record<string, CoreTrack> }).propTracks = propTracks;
  else delete (next as { propTracks?: Record<string, CoreTrack> }).propTracks;
  if (nextBlocks.length > 0) (next as { actionBlocks?: CoreActionBlock[] }).actionBlocks = nextBlocks;
  else delete (next as { actionBlocks?: CoreActionBlock[] }).actionBlocks;
  if (nextLocks === undefined) delete (next as { frameLocks?: typeof nextLocks }).frameLocks;
  else (next as { frameLocks?: typeof nextLocks }).frameLocks = nextLocks;
  return next;
}
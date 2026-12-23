// 程序化实例的属性 / 动作编辑（纯函数，返回新 ClipCore，不碰 DOM / 文件）。
//
// 口径（关键帧为唯一真相）：
//   · 属性面板改数值 = 在播放头所在的局部时刻自动写一条 propTracks 关键帧（没有轨道就先落 t=0 锚点）；
//   · 触发动作包装 = 从当前播放头把 bakeAction 的整组关键帧铺进 propTracks，并给起止时刻补齐全状态帧；
//     actionBlocks 只是这组关键帧的可视分组（记录来源、局部 at/dur、写入属性与锁时长），不是独立数据源；
//   · 动作起止就是普通全局帧：移动 / 删除起止帧统一走 core-frames 的 moveFrame / removeFrame，不提供独立拖拽入口；
//   · 同一实例上写入属性有交集的动作块不能时间重叠（互斥）；写不同属性的动作块可同时存在（分到多条动作带）；
//   · 动作超出存在区间：未锁帧时自动缩到剩余时长；已锁帧（或动作定义锁时长）拒绝并提示。
//   · 动作定义 `lockDur` 不再另存一套块锁：加完动作后统一折成 frameLocks 锁住它的起止帧（可见锁标志）。
import type { CoreActionBlock } from '../../contract/schema/clip-action-block.ts';
import type {
  ClipCore,
  ClipInstance,
  CoreTrack,
  TrackKey,
} from '../../contract/schema/clip-core.ts';
import type { ActionBake, ActionParams, ActionWrap } from '../../contract/types.ts';
import { actionLabelWithParams, bakeAction, resolveActionParams } from '../../runtime/action-wrap.ts';
import { evaluateInstanceProps } from '../../runtime/core-eval.ts';
import { CoreEditError, MIN_DUR, T_EPS, finite, round4 } from './core-errors.ts';
import { addFrameLock, isFramePairLocked, migrateActionLocks } from './core-frame-locks.ts';
import { snapshotFrame } from './core-frames.ts';

const findInstance = (clip: ClipCore, instanceId: string): ClipInstance => {
  const instance = clip.instances.find((item) => item.id === instanceId);
  if (instance === undefined) throw new CoreEditError(`clip "${clip.id}" 里没有实例 "${instanceId}"`);
  return instance;
};


const replaceInstance = (clip: ClipCore, next: ClipInstance): ClipCore => ({
  ...clip,
  instances: clip.instances.map((item) => (item.id === next.id ? next : item)),
});

const checkedLocalT = (instance: ClipInstance, localT: number): number => {
  finite(localT, '属性关键帧时间');
  const dur = instance.existence.dur;
  if (localT < -T_EPS || localT > dur + T_EPS) {
    throw new CoreEditError(
      `属性关键帧时间 ${localT}s 不在实例 "${instance.id}" 的存在区间 [0, ${dur}] 内（关键帧相对出生时刻计）`,
    );
  }
  return round4(Math.min(Math.max(localT, 0), dur));
};

const upsertKey = (keys: readonly TrackKey[] | undefined, t: number, v: number): TrackKey[] => {
  const list = keys === undefined ? [] : [...keys];
  const index = list.findIndex((key) => Math.abs(key.t - t) <= T_EPS);
  if (index >= 0) {
    list[index] = { ...(list[index] as TrackKey), v };
    return list;
  }
  list.push({ t, v });
  list.sort((a, b) => a.t - b.t);
  return list;
};

const withTrack = (instance: ClipInstance, propId: string, keys: readonly TrackKey[]): ClipInstance => {
  const propTracks: Record<string, CoreTrack> = { ...(instance.propTracks ?? {}) };
  if (keys.length === 0) delete propTracks[propId];
  else propTracks[propId] = [...keys];
  const next = { ...instance };
  if (Object.keys(propTracks).length === 0) delete next.propTracks;
  else next.propTracks = propTracks;
  return next;
};

const blockEnd = (block: Pick<CoreActionBlock, 'at' | 'dur'>): number => block.at + block.dur;

const nextBlockId = (blocks: readonly CoreActionBlock[]): string => {
  const used = new Set(blocks.map((block) => block.id));
  let index = 1;
  while (used.has(`act-${index}`)) index += 1;
  return `act-${index}`;
};

const sortBlocks = (blocks: readonly CoreActionBlock[]): CoreActionBlock[] =>
  [...blocks].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));

/** 同实例上写入属性有交集的动作块不能时间重叠（互斥，首尾相接允许）；写不同属性可同时存在。 */
const assertNoOverlap = (
  blocks: readonly CoreActionBlock[],
  selfId: string | undefined,
  at: number,
  dur: number,
  writes: readonly string[],
): void => {
  const end = at + dur;
  for (const other of blocks) {
    if (other.id === selfId) continue;
    const overlap = writes.filter((prop) => other.writes.includes(prop));
    if (overlap.length === 0) continue;
    const otherEnd = blockEnd(other);
    if (at < otherEnd - T_EPS && other.at < end - T_EPS) {
      throw new CoreEditError(
        `动作块「${other.label}」在 ${round4(other.at)}–${round4(otherEnd)}s 已经写了 ${overlap.join('/')}：错开时间或换一段再放`,
      );
    }
  }
};

/** 清掉指定属性在若干局部时间区间（含端点）内的旧键；区间外保留。 */
const clearRanges = (
  instance: ClipInstance,
  props: readonly string[],
  ranges: readonly (readonly [number, number])[],
): ClipInstance => {
  let current = instance;
  for (const propId of props) {
    const old = current.propTracks?.[propId];
    if (old === undefined) continue;
    let kept: readonly TrackKey[] = old;
    for (const [start, end] of ranges) {
      kept = kept.filter((key) => key.t < start - T_EPS || key.t > end + T_EPS);
    }
    current = withTrack(current, propId, kept);
  }
  return current;
};

/** 把一次烘焙结果按 start 偏移铺进 propTracks；调用前应已清过目标区间。 */
const addBaked = (
  instance: ClipInstance,
  action: ActionWrap,
  bake: ActionBake,
  start: number,
): ClipInstance => {
  let current = instance;
  for (const propId of action.writes) {
    const baked = bake.tracks[propId] ?? [];
    const added: TrackKey[] = baked.map((key) => ({
      t: round4(start + key.t),
      v: round4(key.v),
    }));
    const before = current.propTracks?.[propId] ?? [];
    current = withTrack(current, propId, [...before, ...added].sort((a, b) => a.t - b.t));
  }
  return current;
};

const bakeWrap = (
  action: ActionWrap,
  base: Readonly<Record<string, number>>,
  fps: number,
  dur: number,
  params: ActionParams,
): ActionBake => {
  try {
    return bakeAction(action, base, fps, dur, params);
  } catch (error) {
    throw new CoreEditError(error instanceof Error ? error.message : String(error));
  }
};

const snapshotBase = (values: Readonly<Record<string, number>>): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const [id, value] of Object.entries(values)) out[id] = round4(value);
  return out;
};

/** 在播放头局部时刻写一个属性关键帧（自动落帧）；首次建轨且不在 0 刻度时补 t=0 锚点保持过渡平滑。 */
export function writeCorePropKey(
  input: ClipCore,
  instanceId: string,
  localT: number,
  propId: string,
  value: number,
  defaults?: Readonly<Record<string, number>>,
): ClipCore {
  const instance = migrateActionLocks(findInstance(input, instanceId));
  const t = checkedLocalT(instance, localT);
  finite(value, `属性 ${propId}`);
  const existing = instance.propTracks?.[propId];
  let current = instance;
  if ((existing?.length ?? 0) === 0 && t > T_EPS) {
    // 首次建轨的 t=0 锚点也是一帧：补齐基础/骨/其它属性的全状态快照，再写目标属性的起点值。
    current = snapshotFrame(current, 0);
    const startValue = evaluateInstanceProps(instance, 0)[propId] ?? defaults?.[propId] ?? value;
    current = withTrack(current, propId, upsertKey(current.propTracks?.[propId], 0, round4(startValue)));
  }
  // 目标时刻这一帧同样补齐全状态（基础/骨/其它属性），再覆盖目标属性值。
  current = snapshotFrame(current, t);
  const keys = upsertKey(current.propTracks?.[propId], t, round4(value));
  return replaceInstance(input, withTrack(current, propId, keys));
}

/** 把动作包装从当前播放头烘焙成 propTracks 关键帧并登记分组；区间内旧键被覆盖，区间外保留。 */
export function bakeCoreAction(
  input: ClipCore,
  instanceId: string,
  action: ActionWrap,
  localT: number,
  fps: number,
  dur: number,
  defaults?: Readonly<Record<string, number>>,
  params?: ActionParams,
  lockRequested?: boolean,
): ClipCore {
  const instance = migrateActionLocks(findInstance(input, instanceId));
  const start = checkedLocalT(instance, localT);
  let resolved: ActionParams;
  try {
    resolved = resolveActionParams(action, params);
  } catch (error) {
    throw new CoreEditError(error instanceof Error ? error.message : String(error));
  }
  finite(dur, `动作「${action.id}」时长`);
  if (!(dur > 0)) throw new CoreEditError(`动作「${action.id}」时长必须大于 0`);
  const blocks = instance.actionBlocks ?? [];
  const existing = blocks.find((item) => item.actionId === action.id && Math.abs(item.at - start) <= T_EPS);
  const existingLocked = existing !== undefined && isFramePairLocked(instance, existing.at, existing.at + existing.dur);
  const available = round4(instance.existence.dur - start);
  let blockDur = round4(dur);
  const locked = action.lockDur || existingLocked || lockRequested === true;
  if (round4(start + blockDur) > round4(instance.existence.dur) + T_EPS) {
    if (locked) {
      throw new CoreEditError(
        `动作「${action.label}」从 ${start}s 播 ${blockDur}s 会超出实例存在区间 ${instance.existence.dur}s（起止帧已锁定，不能自动缩帧）`,
      );
    }
    if (!(available >= MIN_DUR - T_EPS)) {
      throw new CoreEditError(
        `动作「${action.label}」从 ${start}s 起只剩 ${available}s，不够最短动作时长 ${MIN_DUR}s`,
      );
    }
    blockDur = available;
  }
  if (existingLocked && existing !== undefined && Math.abs(blockDur - existing.dur) > T_EPS) {
    throw new CoreEditError(`动作「${action.label}」起止帧已锁帧：不能改时长（先解锁帧）`);
  }
  const end = round4(start + blockDur);
  const base = snapshotBase({ ...(defaults ?? {}), ...evaluateInstanceProps(instance, start) });
  const bake = bakeWrap(action, base, fps, blockDur, resolved);
  assertNoOverlap(blocks, existing?.id, start, blockDur, action.writes);
  const block: CoreActionBlock = {
    id: existing?.id ?? nextBlockId(blocks),
    actionId: action.id,
    label: actionLabelWithParams(action, resolved),
    at: start,
    dur: blockDur,
    ...(action.params === undefined ? {} : { params: { ...resolved } }),
    writes: [...action.writes],
  };
  const ranges: (readonly [number, number])[] = existing === undefined
    ? [[start, end]]
    : [
        [existing.at, blockEnd(existing)],
        [start, end],
      ];
  const clearProps = [...new Set([...(existing?.writes ?? []), ...action.writes])];
  let current = clearRanges(instance, clearProps, ranges);
  current = addBaked(current, action, bake, start);
  // 加动作就是加帧：起止帧补齐全状态快照（基础四路 + 全部骨 + 其它属性）。
  current = snapshotFrame(current, start);
  current = snapshotFrame(current, end);
  const actionBlocks = sortBlocks([...blocks.filter((item) => item.id !== block.id), block]);
  let next: ClipInstance = { ...current, actionBlocks };
  // 动作默认锁帧，或用户在添加表单勾了「锁定关键帧」：先加动作（算出最终起止帧），再用同一套 frameLocks 锁住这两个帧。
  if (locked) next = addFrameLock(next, start, end);
  return replaceInstance(input, next);
}

/** 给定动作时长与帧率时烘焙会落多少帧（含首尾端点），与 bakeAction 同一公式。 */
export function actionFrameCount(dur: number, fps: number): number {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  if (!(dur > 0) || !Number.isFinite(dur)) return 0;
  return Math.max(1, Math.round(dur * safeFps)) + 1;
}
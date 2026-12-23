// 程序化实例的动作分带布局：propTracks 关键帧是唯一真相，actionBlocks 只是关键帧分组的可视手柄。
// 时间重叠的动作若写不同属性可以同时存在，排到动作第 1 / 2 / … 条并行带（接在基础 / 骨姿态带之后）。
// 动作金线与全局关键帧同一套帧口径：相邻全局帧区间里本带属性确实有变化才成段，段端点吸附在全局帧上；
// 圆点只标动作起止 + 块外手动属性键（块内 30fps 烘焙键保留数据不画点），避免线尾落在烘焙帧、脱离菱形。
import type { ClipInstance, CoreTrack } from './schema/clip-core.ts';
import type { CoreActionBlock } from './schema/clip-action-block.ts';
import { coreKeyTimes } from './core-motion.ts';

const EPS = 1e-6;

/** 一条属性动作带的实际关键帧内容（局部秒）：并集时刻 + 对齐全局帧的过渡段 + 圆点。 */
export interface PropActionLane {
  /** 落在这一带上的动作块分组（可能为空：只有手动落帧、没有动作块）。 */
  readonly blocks: readonly CoreActionBlock[];
  /** 这一带归属的属性 id（按字典序）。 */
  readonly props: readonly string[];
  /** 这些属性轨道原始关键帧时刻并集（升序去重，含块内 30fps 烘焙键，供数据核对）。 */
  readonly times: readonly number[];
  /** 本带属性值变化覆盖的全局帧区间（已合并连续区间，端点必为全局帧时刻）。 */
  readonly segments: readonly (readonly [number, number])[];
  /** 要在属性线上画圆点的时刻：动作起止 + 块外手动属性键（只保留真正落在过渡段上的）。 */
  readonly dots: readonly number[];
}

const overlap = (a: CoreActionBlock, b: CoreActionBlock): boolean =>
  a.at < b.at + b.dur - EPS && b.at < a.at + a.dur - EPS;

const sharesProp = (a: CoreActionBlock, b: CoreActionBlock): boolean =>
  a.writes.some((prop) => b.writes.includes(prop));

const sortedTimesOf = (tracks: Readonly<Record<string, CoreTrack>>, props: readonly string[]): number[] => {
  const times = new Set<number>();
  for (const prop of props) {
    for (const key of tracks[prop] ?? []) times.add(key.t);
  }
  return Array.from(times).sort((a, b) => a - b);
};

/** 各属性原始相邻键的值变化区间（升序，未合并）；只用来判断某段全局帧区间里是否真有运动。 */
const rawChangesOf = (tracks: Readonly<Record<string, CoreTrack>>, props: readonly string[]): [number, number][] => {
  const raw: [number, number][] = [];
  for (const prop of props) {
    const track = tracks[prop] ?? [];
    for (let i = 1; i < track.length; i += 1) {
      const prev = track[i - 1];
      const cur = track[i];
      if (prev !== undefined && cur !== undefined && Math.abs(cur.v - prev.v) > EPS) raw.push([prev.t, cur.t]);
    }
  }
  raw.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return raw;
};

const overlapsOpen = (a: number, b: number, c: number, d: number): boolean => a < d - EPS && c < b - EPS;

/** 把原始变化区间投影到全局相邻帧 [a,b]：只要区间内有真实变化就整段标亮并合并连续区间。 */
const projectToFrames = (
  frames: readonly number[],
  raw: readonly (readonly [number, number])[],
): (readonly [number, number])[] => {
  const merged: [number, number][] = [];
  for (let i = 1; i < frames.length; i += 1) {
    const a = frames[i - 1];
    const b = frames[i];
    if (a === undefined || b === undefined || b <= a + EPS) continue;
    if (!raw.some(([from, to]) => overlapsOpen(from, to, a, b))) continue;
    const last = merged[merged.length - 1];
    if (last !== undefined && a <= last[1] + EPS) last[1] = b;
    else merged.push([a, b]);
  }
  return merged;
};

const insideWritingBlock = (blocks: readonly CoreActionBlock[], prop: string, t: number): boolean =>
  blocks.some((block) => block.writes.includes(prop) && t > block.at + EPS && t < block.at + block.dur - EPS);

const dotsOf = (
  blocks: readonly CoreActionBlock[],
  tracks: Readonly<Record<string, CoreTrack>>,
  props: readonly string[],
  segments: readonly (readonly [number, number])[],
): number[] => {
  const candidates = new Set<number>();
  for (const block of blocks) {
    if (!block.writes.some((prop) => props.includes(prop))) continue;
    candidates.add(block.at);
    candidates.add(block.at + block.dur);
  }
  for (const prop of props) {
    for (const key of tracks[prop] ?? []) {
      if (!insideWritingBlock(blocks, prop, key.t)) candidates.add(key.t);
    }
  }
  return Array.from(candidates)
    .filter((t) => segments.some(([from, to]) => t >= from - EPS && t <= to + EPS))
    .sort((a, b) => a - b);
};

/** 给一个实例算属性动作带：同时动作（写不同属性）分到不同带，同一属性按优先同带 / 首条空闲带排。 */
export function layoutPropActionLanes(instance: ClipInstance): PropActionLane[] {
  const blocks = [...(instance.actionBlocks ?? [])].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const lanes: CoreActionBlock[][] = [];
  for (const block of blocks) {
    const free = (lane: readonly CoreActionBlock[]): boolean => !lane.some((item) => overlap(item, block));
    const shares = (lane: readonly CoreActionBlock[]): boolean => lane.some((item) => sharesProp(item, block));
    let index = lanes.findIndex((lane) => shares(lane) && free(lane));
    if (index < 0) index = lanes.findIndex(free);
    if (index < 0) {
      lanes.push([]);
      index = lanes.length - 1;
    }
    (lanes[index] as CoreActionBlock[]).push(block);
  }
  const tracks = instance.propTracks ?? {};
  const allTrackProps = Object.keys(tracks).filter((prop) => (tracks[prop]?.length ?? 0) > 0);
  // 全状态帧会给静态属性也留一条快照键；值没变过的轨道不占一条动作带（避免空金线抬高存在块）。
  const activeTrackProps = allTrackProps.filter((prop) => rawChangesOf(tracks, [prop]).length > 0);
  if (lanes.length === 0) {
    if (activeTrackProps.length === 0) return [];
    lanes.push([]);
  }
  const owner = new Map<string, number>();
  lanes.forEach((lane, index) => {
    for (const block of lane) {
      for (const prop of block.writes) if (!owner.has(prop)) owner.set(prop, index);
    }
  });
  const allProps = new Set<string>([...activeTrackProps, ...owner.keys()]);
  for (const prop of Array.from(allProps).sort()) if (!owner.has(prop)) owner.set(prop, 0);
  const frames = coreKeyTimes(instance);
  return lanes.map((lane, index) => {
    const props = Array.from(allProps).filter((prop) => owner.get(prop) === index).sort();
    const segments = projectToFrames(frames, rawChangesOf(tracks, props));
    return {
      blocks: lane,
      props,
      times: sortedTimesOf(tracks, props),
      segments,
      dots: dotsOf(lane, tracks, props, segments),
    };
  });
}

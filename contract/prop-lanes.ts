// 程序化实例的动作分带布局：propTracks 关键帧是唯一真相，actionBlocks 只是关键帧分组的可视手柄。
// 时间重叠的动作若写不同属性可以同时存在，排到动作第 1 / 2 / … 条并行带（接在基础 / 骨姿态带之后）。
import type { ClipInstance, CoreTrack } from './schema/clip-core.ts';
import type { CoreActionBlock } from './schema/clip-action-block.ts';

const EPS = 1e-6;

/** 一条属性动作带的实际关键帧内容（局部秒）：并集时刻 + 变值过渡段。 */
export interface PropActionLane {
  /** 落在这一带上的动作块分组（可能为空：只有手动落帧、没有动作块）。 */
  readonly blocks: readonly CoreActionBlock[];
  /** 这一带归属的属性 id（按字典序）。 */
  readonly props: readonly string[];
  /** 这些属性轨道关键帧时刻并集（升序去重）：时间轴上逐个画成圆点 / 菱形。 */
  readonly times: readonly number[];
  /** 相邻关键帧间确实发生数值变化的过渡段（已合并重叠，升序）。 */
  readonly segments: readonly (readonly [number, number])[];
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

const segmentsOf = (tracks: Readonly<Record<string, CoreTrack>>, props: readonly string[]): (readonly [number, number])[] => {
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
  const merged: [number, number][] = [];
  for (const seg of raw) {
    const last = merged[merged.length - 1];
    if (last !== undefined && seg[0] <= last[1] + EPS) last[1] = Math.max(last[1], seg[1]);
    else merged.push([seg[0], seg[1]]);
  }
  return merged;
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
  const activeTrackProps = allTrackProps.filter((prop) => segmentsOf(tracks, [prop]).length > 0);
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
  return lanes.map((lane, index) => {
    const props = Array.from(allProps).filter((prop) => owner.get(prop) === index).sort();
    return {
      blocks: lane,
      props,
      times: sortedTimesOf(tracks, props),
      segments: segmentsOf(tracks, props),
    };
  });
}
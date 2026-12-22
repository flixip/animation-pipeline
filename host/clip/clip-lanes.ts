// 时间轴「轨道（track / lane）↔ 存在块」的纯换算。
//
// 口径（2026-12-19 用户修正）：
//   - 一条时间轴轨道可以容纳多个存在块，只要它们在时间上不重叠（首尾正好相接允许）；
//   - 轨道从上到下编号 0..n-1，0 = 最前层（和原来的图层序一致）；`ClipCore.instances` 数组顺序
//     仍然从最后层排到最前层，所以规范化后的数据顺序 = 轨道从下到上，同轨内按 at 升序；
//   - `existence.lane` 缺省 = 旧数据（一个实例一行）或还没排过轨：读取时用一个保 z 序的区间排轨
//     自动折叠成紧凑轨道；一旦拖拽/加实例，就把所有实例的 lane 写实成显式轨道，之后行为稳定；
//   - 同一条轨道上不允许两个存在块时间重叠：横向拖拽夹在邻块边缘，竖向换轨若目标轨道该时段冲突
//     会被拒绝（抛 CoreEditError，界面给就地原因）。
import type { ClipCore, ClipInstance } from '../../contract/schema/clip-core.ts';
import { CoreEditError } from '../app/core-edit.ts';

/** 两个存在块的时间区间是否真的相交（首尾相接不算重叠）。 */
const EPS = 1e-6;
export function blocksOverlap(a: ClipInstance, b: ClipInstance): boolean {
  const aStart = a.existence.at;
  const aEnd = aStart + a.existence.dur;
  const bStart = b.existence.at;
  const bEnd = bStart + b.existence.dur;
  return aStart < bEnd - EPS && bStart < aEnd - EPS;
}

export interface LaneRow {
  /** 轨道号（显式模式下可能不连续；视图按升序排列）。 */
  readonly lane: number;
  readonly instances: readonly ClipInstance[];
}

export interface LaneLayout {
  /** 从上到下的轨道列表（rows[0] = 最前层）。 */
  readonly rows: readonly LaneRow[];
  /** 实例 id -> 在 rows 里的下标（用于竖拖落点 / 行 DOM 查找）。 */
  readonly rowOf: ReadonlyMap<string, number>;
  /** 实例 id -> 轨道号。 */
  readonly laneOf: ReadonlyMap<string, number>;
}

const sortRowInstances = (list: readonly ClipInstance[]): ClipInstance[] =>
  [...list].sort((a, b) => a.existence.at - b.existence.at || a.id.localeCompare(b.id));

function rowsFromGroups(groups: ReadonlyMap<number, readonly ClipInstance[]>): LaneRow[] {
  return [...groups.entries()]
    .filter(([, list]) => list.length > 0)
    .sort((a, b) => a[0] - b[0])
    .map(([lane, list]) => ({ lane, instances: sortRowInstances(list) }));
}

/**
 * 旧数据 / 还没写实 lane 的默认排轨：按显示顺序（最前层 → 最后层，即 instances 反转）逐个放进
 * 「不比任何重叠的前层块更靠上」的最靠上空轨。这样同一轨道上的块不重叠，同时重叠的块仍然
 * 遵守原来的前层在上、后层在下。
 */
function autoAssignLanes(instances: readonly ClipInstance[]): Map<string, number> {
  const display = [...instances].reverse();
  const placed: { readonly instance: ClipInstance; readonly lane: number }[] = [];
  const byLane = new Map<number, ClipInstance[]>();
  const assigned = new Map<string, number>();
  for (const instance of display) {
    let minLane = 0;
    for (const item of placed) {
      if (blocksOverlap(instance, item.instance)) minLane = Math.max(minLane, item.lane + 1);
    }
    let lane = minLane;
    while ((byLane.get(lane) ?? []).some((other) => blocksOverlap(instance, other))) lane += 1;
    const list = byLane.get(lane);
    if (list === undefined) byLane.set(lane, [instance]);
    else list.push(instance);
    placed.push({ instance, lane });
    assigned.set(instance.id, lane);
  }
  return assigned;
}

/** 计算当前 clip 的时间轴轨道视图（不写盘）。没有 lane 的旧数据会自动紧凑排轨。 */
export function resolveLanes(clip: ClipCore): LaneLayout {
  const instances = clip.instances;
  const rowOf = new Map<string, number>();
  const laneOf = new Map<string, number>();
  if (instances.length === 0) return { rows: [], rowOf, laneOf };

  const hasAnyLane = instances.some((item) => item.existence.lane !== undefined);
  const allHaveLane = hasAnyLane && instances.every((item) => item.existence.lane !== undefined);
  let rows: LaneRow[];
  if (allHaveLane) {
    const groups = new Map<number, ClipInstance[]>();
    for (const instance of instances) {
      const lane = instance.existence.lane as number;
      const list = groups.get(lane);
      if (list === undefined) groups.set(lane, [instance]);
      else list.push(instance);
    }
    rows = rowsFromGroups(groups);
  } else if (!hasAnyLane) {
    // 旧数据：按当前一实例一行的显示顺序自动合并同轨。
    const assigned = autoAssignLanes(instances);
    const groups = new Map<number, ClipInstance[]>();
    for (const instance of instances) {
      const lane = assigned.get(instance.id) as number;
      const list = groups.get(lane);
      if (list === undefined) groups.set(lane, [instance]);
      else list.push(instance);
    }
    rows = rowsFromGroups(groups);
  } else {
    // 混合状态（手改文件 / 半迁移）：也按显示顺序重排，避免脏数据把视图搞乱。
    const assigned = autoAssignLanes(instances);
    const groups = new Map<number, ClipInstance[]>();
    for (const instance of instances) {
      const lane = assigned.get(instance.id) as number;
      const list = groups.get(lane);
      if (list === undefined) groups.set(lane, [instance]);
      else list.push(instance);
    }
    rows = rowsFromGroups(groups);
  }

  rows.forEach((row, index) => {
    for (const instance of row.instances) {
      rowOf.set(instance.id, index);
      laneOf.set(instance.id, row.lane);
    }
  });
  return { rows, rowOf, laneOf };
}

/** 把分组按「从上到下」的轨道排成数据数组：instances 从最后层到最前层（轨道从下到上），写实紧凑 lane。 */
function materializeRows(rows: readonly LaneRow[]): ClipInstance[] {
  const ordered = [...rows].sort((a, b) => a.lane - b.lane);
  const out: ClipInstance[] = [];
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    const row = ordered[index];
    if (row === undefined) continue;
    for (const instance of sortRowInstances(row.instances)) {
      out.push({ ...instance, existence: { ...instance.existence, lane: index } });
    }
  }
  return out;
}

/** 把所有实例的轨道写实为紧凑的显式 `existence.lane`（保留当前排轨结果与重叠块的前后关系）。 */
export function ensureExplicitLanes(clip: ClipCore): ClipCore {
  if (clip.instances.length === 0) return clip;
  const layout = resolveLanes(clip);
  return { ...clip, instances: materializeRows(layout.rows) };
}

/**
 * 新加实例（追加在数组末尾 = 最前层）：如果当前 clip 已经在用显式轨道，就把新实例放到最上面
 * 的 0 号轨；0 号轨该时段已有块重叠时，把已有轨道整体下移一号再放新轨 0，保持「新实例最前」。
 * 旧数据（全都没 lane）仍保持缺省，让读取时的自动排轨去处理。
 */
export function withNewFrontInstance(clip: ClipCore, instance: ClipInstance): ClipCore {
  const hasAnyLane = clip.instances.some((item) => item.existence.lane !== undefined);
  if (!hasAnyLane) return { ...clip, instances: [...clip.instances, instance] };
  const base = ensureExplicitLanes(clip);
  const layout = resolveLanes(base);
  const topRow = layout.rows[0]?.instances ?? [];
  const conflict = topRow.some((other) => blocksOverlap(instance, other));
  const existing = conflict
    ? base.instances.map((item) => ({
        ...item,
        existence: { ...item.existence, lane: (item.existence.lane ?? 0) + 1 },
      }))
    : [...base.instances];
  const next: ClipInstance = { ...instance, existence: { ...instance.existence, lane: 0 } };
  return { ...clip, instances: [...existing, next] };
}

/**
 * 竖向把一个存在块挪到第 `targetRowIndex` 条轨道（从上往下数，0 = 最上面）。
 * `targetRowIndex === layout.rows.length` 表示时间轴最下方始终预留的那条空轨：在那里落下会新建一条最下层轨道。
 * 目标轨道该时段与别的块重叠时抛 CoreEditError；成功返回写实 lane 且重排好数组顺序的 clip。
 */
export function assignLane(clip: ClipCore, instanceId: string, targetRowIndex: number): ClipCore {
  const base = ensureExplicitLanes(clip);
  const layout = resolveLanes(base);
  const fromIndex = layout.rowOf.get(instanceId);
  if (fromIndex === undefined) throw new CoreEditError(`实例 "${instanceId}" 不存在`);
  const target = Math.trunc(targetRowIndex);
  if (target < 0 || target > layout.rows.length) {
    throw new CoreEditError(`目标轨道不存在（只有 ${layout.rows.length} 条轨道和 1 条空轨）`);
  }
  if (target === fromIndex) return base;
  const instance = base.instances.find((item) => item.id === instanceId);
  if (instance === undefined) throw new CoreEditError(`实例 "${instanceId}" 不存在`);
  const targetRow = layout.rows[target];
  const conflict = targetRow?.instances.find((other) => other.id !== instanceId && blocksOverlap(instance, other));
  if (conflict !== undefined) {
    const a = instance.existence.at.toFixed(2);
    const b = (instance.existence.at + instance.existence.dur).toFixed(2);
    throw new CoreEditError(
      `目标轨道在 ${a}–${b}s 已经有「${conflict.id}」了：错开时间，或换一条轨道`,
    );
  }
  const groups = new Map<number, ClipInstance[]>();
  for (const row of layout.rows) groups.set(row.lane, [...row.instances]);
  const fromRow = layout.rows[fromIndex];
  if (fromRow === undefined) return base;
  const fromList = (groups.get(fromRow.lane) ?? []).filter((item) => item.id !== instanceId);
  if (fromList.length === 0) groups.delete(fromRow.lane);
  else groups.set(fromRow.lane, fromList);
  if (targetRow === undefined) {
    const maxLane = layout.rows.reduce((max, row) => Math.max(max, row.lane), -1);
    groups.set(maxLane + 1, [instance]);
  } else {
    const targetList = groups.get(targetRow.lane) ?? [];
    groups.set(targetRow.lane, [...targetList, instance]);
  }
  return { ...base, instances: materializeRows(rowsFromGroups(groups)) };
}

/** 竖拖时判断目标轨道是否有时间冲突；返回冲突块（没有 / 拖回自己所在轨返回 null）。 */
export function laneDropConflict(clip: ClipCore, instanceId: string, targetRowIndex: number): ClipInstance | null {
  const layout = resolveLanes(clip);
  const targetRow = layout.rows[targetRowIndex];
  if (targetRow === undefined) return null;
  if (targetRow.instances.some((item) => item.id === instanceId)) return null;
  const instance = clip.instances.find((item) => item.id === instanceId);
  if (instance === undefined) return null;
  return targetRow.instances.find((other) => blocksOverlap(instance, other)) ?? null;
}

export interface LaneNeighborBounds {
  /** 同轨左边最近块（或 0）的结束时刻；拖块身/左缘不能越过它。 */
  readonly minAt: number;
  /** 同轨右边最近块的开始时刻；Infinity 表示右边没块。 */
  readonly nextAt: number;
}

/** 同轨邻居边界；实例没有显式 lane（旧数据还没写实）时返回 null（不做同轨夹取）。 */
export function laneBounds(clip: ClipCore, instance: ClipInstance): LaneNeighborBounds | null {
  const lane = instance.existence.lane;
  if (lane === undefined) return null;
  const origAt = instance.existence.at;
  const origEnd = origAt + instance.existence.dur;
  let minAt = 0;
  let nextAt = Infinity;
  for (const other of clip.instances) {
    if (other.id === instance.id || other.existence.lane !== lane) continue;
    const start = other.existence.at;
    const end = start + other.existence.dur;
    if (end <= origAt + EPS) minAt = Math.max(minAt, end);
    else if (start >= origEnd - EPS) nextAt = Math.min(nextAt, start);
  }
  return { minAt, nextAt };
}
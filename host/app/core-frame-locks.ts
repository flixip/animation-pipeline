// 帧锁（锁帧）纯函数：把两颗全局帧绑成「间隔固定」的关系。
//
// 锁帧不改关键帧数据本身，只在实例上记一对时刻 `frameLocks: [{a,b}]`；
// 拖动任一锁帧端点时，连通的一组帧一起平移（间隔与顺序保持不变）；
// 删除其中一帧时，只解除涉及它的锁关系，另一帧保留为普通帧。
import type { ClipInstance } from '../../contract/schema/clip-core.ts';
import { coreKeyTimes } from '../../contract/core-motion.ts';
import { CoreEditError, T_EPS, finite, round4 } from './core-errors.ts';

type FrameLocks = NonNullable<ClipInstance['frameLocks']>;
type FrameLock = FrameLocks[number];

const near = (a: number, b: number): boolean => Math.abs(a - b) <= T_EPS;

const normalizeLocks = (locks: readonly FrameLock[]): FrameLocks =>
  locks
    .map((lock) => ({ a: Math.min(lock.a, lock.b), b: Math.max(lock.a, lock.b) }))
    .sort((x, y) => x.a - y.a || x.b - y.b);

/** 当前实例是否已经锁住了这两颗帧（忽略 a/b 顺序）。 */
export function isFramePairLocked(instance: ClipInstance, aInput: number, bInput: number): boolean {
  const a = round4(aInput);
  const b = round4(bInput);
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return (instance.frameLocks ?? []).some(
    (lock) => (near(lock.a, lo) && near(lock.b, hi)) || (near(lock.a, hi) && near(lock.b, lo)),
  );
}

/** 与 t 通过锁帧连通的全部全局帧时刻（升序；包含 t 本身）。 */
export function frameLockCluster(instance: ClipInstance, tInput: number): number[] {
  const t = round4(finite(tInput, '帧时间'));
  const frames = coreKeyTimes(instance);
  const first = frames.find((time) => near(time, t));
  if (first === undefined) return [];
  const cluster = [first];
  const queue = [first];
  while (queue.length > 0) {
    const cur = queue.shift() as number;
    for (const lock of instance.frameLocks ?? []) {
      const other = near(lock.a, cur) ? lock.b : near(lock.b, cur) ? lock.a : undefined;
      if (other === undefined) continue;
      const actual = frames.find((time) => near(time, other));
      if (actual === undefined || cluster.some((time) => near(time, actual))) continue;
      cluster.push(actual);
      queue.push(actual);
    }
  }
  return cluster.sort((a, b) => a - b);
}

/** 切换一对帧的锁帧关系：已锁则解锁，未锁则加锁（返回新实例；不修改入参）。 */
export function toggleFrameLock(instance: ClipInstance, aInput: number, bInput: number): ClipInstance {
  const a = round4(finite(aInput, '锁帧端点 a'));
  const b = round4(finite(bInput, '锁帧端点 b'));
  if (near(a, b)) throw new CoreEditError('锁帧需要选两个不同时刻的帧');
  const frames = coreKeyTimes(instance);
  if (!frames.some((time) => near(time, a)) || !frames.some((time) => near(time, b))) {
    throw new CoreEditError(`实例 "${instance.id}" 找不到要锁的帧（${a}s / ${b}s）`);
  }
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const current = instance.frameLocks ?? [];
  const wasLocked = isFramePairLocked(instance, lo, hi);
  const nextLocks = wasLocked
    ? current.filter((lock) => !((near(lock.a, lo) && near(lock.b, hi)) || (near(lock.a, hi) && near(lock.b, lo))))
    : normalizeLocks([...current, { a: lo, b: hi }]);
  const next: ClipInstance = { ...instance };
  if (nextLocks.length === 0) delete (next as { frameLocks?: FrameLocks }).frameLocks;
  else (next as { frameLocks?: FrameLocks }).frameLocks = nextLocks;
  return next;
}

/** 一批连通帧整体平移 delta 后，同步平移所有锁帧端点（两端同属该批帧，间隔保持不变）。 */
export function shiftFrameLocks(
  locks: FrameLocks | undefined,
  movedTimes: readonly number[],
  delta: number,
): FrameLocks | undefined {
  if (locks === undefined || locks.length === 0) return undefined;
  let changed = false;
  const mapped = locks.map((lock) => {
    const shift = (time: number): number => {
      if (!movedTimes.some((moved) => near(moved, time))) return time;
      changed = true;
      return round4(time + delta);
    };
    const a = shift(lock.a);
    const b = shift(lock.b);
    return { a: Math.min(a, b), b: Math.max(a, b) };
  });
  return changed ? normalizeLocks(mapped) : locks;
}

/** 删除若干帧时清掉涉及这些时刻的锁帧关系；没有锁了返回 undefined。 */
export function removeFrameLocksAt(
  locks: FrameLocks | undefined,
  removedTimes: readonly number[],
): FrameLocks | undefined {
  if (locks === undefined || locks.length === 0) return undefined;
  const kept = locks.filter(
    (lock) => !removedTimes.some((time) => near(lock.a, time) || near(lock.b, time)),
  );
  if (kept.length === 0) return undefined;
  return kept.length === locks.length ? locks : normalizeLocks(kept);
}

/** 拖动锁帧组后，把多选里的时刻同步到新位置；被拖的主帧放末尾（= selectedKey）。 */
export function movedFrameSelection(
  instance: ClipInstance,
  keyFrom: number,
  selectedKeys: readonly number[],
  delta: number,
  movedTo: number,
): number[] {
  const cluster = frameLockCluster(instance, keyFrom);
  const moved = selectedKeys
    .map((key) => (cluster.some((time) => near(time, key)) ? round4(key + delta) : round4(key)))
    .filter((key) => !near(key, movedTo));
  return [...moved, round4(movedTo)];
}
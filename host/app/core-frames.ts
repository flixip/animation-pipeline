// 统一「帧」模型的核心纯函数（实例级，不碰 DOM / 文件）。
//
// 一帧 = 某一时刻实例的完整状态快照：基础四路 + 全部骨姿态 + 全部连续属性。
// 手动打帧 / 改属性 / 烘焙动作都走同一套写帧逻辑；动作起止是普通帧，动作端点不再有独立拖拽语义。
// 移帧 / 删帧（含锁帧组）在 frame-move.ts。
import type {
  ClipInstance,
  CoreEase,
  CoreMotion,
  CoreTrack,
  CoreTransform,
  TrackKey,
} from '../../contract/schema/clip-core.ts';
import { CORE_BASE_CHANNELS } from '../../contract/core-motion.ts';
import { evaluateInstanceProps, sampleAngleTrack, sampleTrack } from '../../runtime/core-eval.ts';
import { CoreEditError, T_EPS, finite, round4 } from './core-errors.ts';

const near = (a: number, b: number): boolean => Math.abs(a - b) <= T_EPS;

export interface CoreFrameSample {
  readonly base: CoreTransform;
  readonly bones: Readonly<Record<string, number>>;
  readonly props: Readonly<Record<string, number>>;
}

export const keyIndexAt = (track: readonly TrackKey[] | undefined, t: number): number =>
  track === undefined ? -1 : track.findIndex((key) => near(key.t, t));

const putKey = (
  track: readonly TrackKey[] | undefined,
  t: number,
  v: number,
  ease: CoreEase | undefined,
  overwrite: boolean,
): TrackKey[] => {
  const list = track === undefined ? [] : [...track];
  const index = keyIndexAt(list, t);
  if (index >= 0) {
    if (!overwrite) return list;
    const old = list[index] as TrackKey;
    list[index] = { ...old, v, ...(ease === undefined ? {} : { ease }) };
    return list;
  }
  const next: TrackKey = { t, v, ...(ease === undefined ? {} : { ease }) };
  list.push(next);
  list.sort((a, b) => a.t - b.t);
  return list;
};

/** 取实例在局部时刻 t 的完整状态读数（基础四路 / 全部已知骨 / 全部已知属性）。 */
export function sampleInstanceState(instance: ClipInstance, t: number): CoreFrameSample {
  const localT = Math.min(Math.max(t, 0), instance.existence.dur);
  const base = instance.motion?.base;
  const initial = instance.placement;
  const baseValues: CoreTransform = {
    x: sampleTrack(base?.x, initial.x, localT),
    y: sampleTrack(base?.y, initial.y, localT),
    rot: sampleAngleTrack(base?.rot, initial.rot, localT),
    scale: sampleTrack(base?.scale, initial.scale, localT),
  };
  const boneIds = new Set<string>([
    ...Object.keys(instance.pose ?? {}),
    ...Object.keys(instance.motion?.bones ?? {}),
  ]);
  const bones: Record<string, number> = {};
  for (const id of Array.from(boneIds).sort()) {
    bones[id] = sampleAngleTrack(instance.motion?.bones?.[id], instance.pose?.[id] ?? 0, localT);
  }
  return { base: baseValues, bones, props: evaluateInstanceProps(instance, localT) };
}

const setTrackMap = (
  oldTracks: Readonly<Record<string, CoreTrack>> | undefined,
  updates: Readonly<Record<string, CoreTrack>>,
): Record<string, CoreTrack> | undefined => {
  const next: Record<string, CoreTrack> = { ...(oldTracks ?? {}), ...updates };
  for (const [id, track] of Object.entries(next)) if (track.length === 0) delete next[id];
  return Object.keys(next).length === 0 ? undefined : next;
};

export const cleanMotionOf = (motion: CoreMotion | undefined): CoreMotion | undefined => {
  if (motion === undefined) return undefined;
  const baseOut: NonNullable<CoreMotion['base']> = {};
  for (const channel of CORE_BASE_CHANNELS) {
    const track = motion.base?.[channel];
    if (track !== undefined && track.length > 0) baseOut[channel] = track;
  }
  const bonesOut: Record<string, CoreTrack> = {};
  for (const [id, track] of Object.entries(motion.bones ?? {})) {
    if (track.length > 0) bonesOut[id] = track;
  }
  const hasBase = Object.keys(baseOut).length > 0;
  const hasBones = Object.keys(bonesOut).length > 0;
  if (!hasBase && !hasBones) return undefined;
  return { ...(hasBase ? { base: baseOut } : {}), ...(hasBones ? { bones: bonesOut } : {}) };
};

const snapshotPropsAt = (instance: ClipInstance, t: number): ClipInstance => {
  const values = evaluateInstanceProps(instance, t);
  const ids = new Set([...Object.keys(instance.props ?? {}), ...Object.keys(instance.propTracks ?? {})]);
  const propTracks: Record<string, CoreTrack> = { ...(instance.propTracks ?? {}) };
  let changed = false;
  for (const id of Array.from(ids).sort()) {
    const old = propTracks[id];
    if (keyIndexAt(old, t) >= 0) continue;
    propTracks[id] = putKey(old, t, round4(values[id] ?? 0), undefined, false);
    changed = true;
  }
  if (!changed) return instance;
  return { ...instance, propTracks };
};

const writePoseTracks = (
  instance: ClipInstance,
  t: number,
  sample: CoreFrameSample,
  pose: { readonly base?: Partial<CoreTransform>; readonly bones?: Readonly<Record<string, number>> } | undefined,
  ease: CoreEase | undefined,
): CoreMotion => {
  const oldMotion = instance.motion;
  const base: NonNullable<CoreMotion['base']> = { ...(oldMotion?.base ?? {}) };
  for (const channel of CORE_BASE_CHANNELS) {
    const given = pose?.base?.[channel];
    if (given !== undefined) {
      finite(given, `base.${channel}`);
      if (channel === 'scale' && !(given > 0)) throw new CoreEditError('scale 关键帧的值必须大于 0');
      base[channel] = putKey(base[channel], t, given, ease, true);
    } else if (base[channel] === undefined || keyIndexAt(base[channel], t) < 0) {
      base[channel] = putKey(base[channel], t, sample.base[channel], ease, false);
    }
  }
  const boneIds = new Set<string>([
    ...Object.keys(instance.pose ?? {}),
    ...Object.keys(oldMotion?.bones ?? {}),
    ...Object.keys(pose?.bones ?? {}),
  ]);
  const bones: Record<string, CoreTrack> = { ...(oldMotion?.bones ?? {}) };
  for (const id of Array.from(boneIds).sort()) {
    if (id.length === 0) throw new CoreEditError('骨 id 不能为空');
    const given = pose?.bones?.[id];
    if (given !== undefined) {
      finite(given, `pose.${id}`);
      bones[id] = putKey(bones[id], t, given, ease, true);
    } else if (bones[id] === undefined || keyIndexAt(bones[id], t) < 0) {
      bones[id] = putKey(bones[id], t, sample.bones[id] ?? 0, ease, false);
    }
  }
  return cleanMotionOf({ base, bones }) ?? { base };
};

/**
 * 在局部时刻 t 写一帧：补齐这一时刻所有状态（基础四路 + 全部骨 + 全部属性），
 * 再把 `pose` 里显式给出的通道覆盖上去（已有帧也补全缺失通道，但不动未给出的已有键值）。
 */
export function writePoseFrame(
  instance: ClipInstance,
  t: number,
  pose?: { readonly base?: Partial<CoreTransform>; readonly bones?: Readonly<Record<string, number>> },
  ease?: CoreEase,
): ClipInstance {
  const sample = sampleInstanceState(instance, t);
  const motion = writePoseTracks(instance, t, sample, pose, ease);
  const withProps = snapshotPropsAt({ ...instance, motion }, t);
  return withProps;
}

/** 在局部时刻 t 把缺的状态键补成全状态快照（不改任何已有键的值）。 */
export function snapshotFrame(instance: ClipInstance, t: number): ClipInstance {
  return writePoseFrame(instance, t);
}
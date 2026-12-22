// 核心剪辑模型的只读换算（不依赖 runtime / host）。
//
// 底层姿态按通道存轨道；界面上的「一帧」= 某一时刻实例全部状态（基础 + 骨姿态 + 属性）的快照。
// 这个文件负责把帧算出来：有哪些时刻（coreKeyTimes）、某一刻各通道写了什么值 / 什么 ease
// （coreKeyChannels / coreEasesAt）、以及实例里最晚的关键帧时间（coreMaxKeyTime）。
import type { ClipInstance, CoreEase, CoreTrack, TrackKey } from './schema/clip-core.ts';

/** 基础变换的四条通道；顺序固定，便于界面与测试稳定遍历。 */
export const CORE_BASE_CHANNELS = ['x', 'y', 'rot', 'scale'] as const;
export type CoreBaseChannel = (typeof CORE_BASE_CHANNELS)[number];

const T_EPS = 1e-6;

const dedupeTimes = (times: number[]): number[] => {
  times.sort((a, b) => a - b);
  const out: number[] = [];
  for (const t of times) {
    const last = out[out.length - 1];
    if (last === undefined || Math.abs(t - last) > T_EPS) out.push(t);
  }
  return out;
};

/** 只算基础 / 骨姿态轨道上的关键帧时间（运动段推导用，不掺属性帧）。 */
const motionKeyTimes = (instance: ClipInstance): number[] => {
  const times: number[] = [];
  const collect = (track: CoreTrack | undefined): void => {
    if (track === undefined) return;
    for (const key of track) times.push(key.t);
  };
  const base = instance.motion?.base;
  if (base !== undefined) {
    collect(base.x);
    collect(base.y);
    collect(base.rot);
    collect(base.scale);
  }
  if (instance.motion?.bones !== undefined) {
    for (const track of Object.values(instance.motion.bones)) collect(track);
  }
  return dedupeTimes(times);
};

/**
 * 实例上所有「帧」的局部时刻并集（相对存在起点，升序去重）。
 *
 * 一帧 = 这一时刻实例的完整状态：基础/骨姿态关键帧、动作起止、块外手动属性键都在同一个集合里；
 * 动作块内部 30fps 采样键只是时间采样数据，不单独成为帧，不进入这个集合。
 */
export function coreKeyTimes(instance: ClipInstance): number[] {
  const times = motionKeyTimes(instance);
  const blocks = instance.actionBlocks ?? [];
  for (const block of blocks) {
    times.push(block.at, block.at + block.dur);
  }
  for (const [prop, track] of Object.entries(instance.propTracks ?? {})) {
    for (const key of track) {
      const insideBlock = blocks.some(
        (block) => block.writes.includes(prop) && key.t > block.at + T_EPS && key.t < block.at + block.dur - T_EPS,
      );
      if (!insideBlock) times.push(key.t);
    }
  }
  return dedupeTimes(times);
}

/** 实例上最晚的关键帧时间；一个关键帧都没有返回 null。 */
export function coreMaxKeyTime(instance: ClipInstance): number | null {
  const times = coreKeyTimes(instance);
  const last = times[times.length - 1];
  return last === undefined ? null : last;
}

/** 某一刻被写进关键帧的一个通道读数（界面显示「这一帧写了什么」用）。 */
export interface CoreKeyChannel {
  /** base 四路或骨。 */
  readonly group: 'base' | 'bone';
  /** x / y / rot / scale，或骨 id。 */
  readonly label: string;
  readonly v: number;
  /** 归一化后的 ease（数据里省略 = linear）。 */
  readonly ease: CoreEase;
}

const EASE_ORDER: readonly CoreEase[] = ['linear', 'inOut', 'hold'];

const keyAt = (track: CoreTrack | undefined, t: number): TrackKey | undefined =>
  track?.find((key) => Math.abs(key.t - t) <= T_EPS);

/**
 * 局部时刻 t 上「有关键帧」的通道读数：base 按 x→y→rot→scale，骨按 id 字典序。
 *
 * 只列真正在 t 上有帧的通道——它是那个菱形关键帧实际写下的东西；没写的通道按轨道插值，
 * 不在这里冒充成"这一帧的值"。
 */
export function coreKeyChannels(instance: ClipInstance, t: number): CoreKeyChannel[] {
  const out: CoreKeyChannel[] = [];
  const base = instance.motion?.base;
  for (const channel of CORE_BASE_CHANNELS) {
    const key = keyAt(base?.[channel], t);
    if (key !== undefined) out.push({ group: 'base', label: channel, v: key.v, ease: key.ease ?? 'linear' });
  }
  const bones = instance.motion?.bones;
  if (bones !== undefined) {
    for (const bone of Object.keys(bones).sort()) {
      const key = keyAt(bones[bone], t);
      if (key !== undefined) out.push({ group: 'bone', label: bone, v: key.v, ease: key.ease ?? 'linear' });
    }
  }
  return out;
}

/** 局部时刻 t 上各通道关键帧的 ease 集合（归一化、按 linear→inOut→hold 排序）；「混合」时长度 > 1。 */
export function coreEasesAt(instance: ClipInstance, t: number): CoreEase[] {
  const seen = new Set<CoreEase>();
  for (const channel of coreKeyChannels(instance, t)) seen.add(channel.ease);
  return EASE_ORDER.filter((ease) => seen.has(ease));
}

/**
 * 时间轴上的「动作段」（`o---o`）：相邻两颗聚合关键帧之间，基础变换 / 骨姿态是否真的有过渡。
 *
 * 为什么从关键帧对推：新模型没有独立动作块，"动作"就是两个状态之间的那段过渡。
 * 一条通道在 [a,b] 覆盖且两端值不同（或起点 ease=hold，定格式保持也算一段）才算这段在动；
 * 只有一颗关键帧、或前后值相同又不是 hold，就不画线。
 */
export interface CoreActionSegment {
  /** 段起点局部秒。 */
  readonly from: number;
  /** 段终点局部秒。 */
  readonly to: number;
  /** 基础变换四路里有人在动。 */
  readonly base: boolean;
  /** 骨姿态里有人在动。 */
  readonly bones: boolean;
  /** 这一段是定格式保持（画虚线）。 */
  readonly hold: boolean;
}

const spanActive = (track: CoreTrack | undefined, a: number, b: number): boolean => {
  if (track === undefined) return false;
  for (let i = 0; i < track.length - 1; i += 1) {
    const from = track[i];
    const to = track[i + 1];
    if (from === undefined || to === undefined) continue;
    if (from.t <= a + T_EPS && to.t >= b - T_EPS) {
      return Math.abs(to.v - from.v) > T_EPS || from.ease === 'hold';
    }
  }
  return false;
};

export function coreActionSegments(instance: ClipInstance): CoreActionSegment[] {
  const times = motionKeyTimes(instance);
  if (times.length < 2) return [];
  const base = instance.motion?.base;
  const bones = instance.motion?.bones;
  const out: CoreActionSegment[] = [];
  for (let i = 0; i < times.length - 1; i += 1) {
    const a = times[i];
    const b = times[i + 1];
    if (a === undefined || b === undefined) continue;
    const baseOn = CORE_BASE_CHANNELS.some((channel) => spanActive(base?.[channel], a, b));
    const bonesOn =
      bones !== undefined && Object.keys(bones).some((bone) => spanActive(bones[bone], a, b));
    if (!baseOn && !bonesOn) continue;
    const eases = coreEasesAt(instance, a);
    const hold = eases.length > 0 && eases.every((ease) => ease === 'hold');
    out.push({ from: a, to: b, base: baseOn, bones: bonesOn, hold });
  }
  return out;
}
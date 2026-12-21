// 核心剪辑模型的纯编辑操作（不碰 DOM / 文件；返回新对象）。
//
// 只做最小一套：写姿态关键帧、拖关键帧、删关键帧、改存在区间。
// 所有时刻参数都是**相对存在起点的局部秒**；存在块整体搬动时关键帧不用改。
import type {
  ClipCore,
  ClipInstance,
  CoreCameraKey,
  CoreCard,
  CoreEase,
  CoreExistence,
  CoreMotion,
  CoreText,
  CoreTrack,
  CoreTransform,
  TrackKey,
} from '../../contract/schema/clip-core.ts';
import { CoreCardSchema, CoreTextSchema } from '../../contract/schema/clip-core.ts';
import { clipAudioOverflow } from '../../contract/schema/audio.ts';
import type { CameraPose } from '../../runtime/camera.ts';
import { cameraKeyTimes } from '../../runtime/camera.ts';
import { coreKeyTimes, coreMaxKeyTime } from '../../contract/core-motion.ts';

export class CoreEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CoreEditError';
  }
}

const T_EPS = 1e-6;
/** 存在块的最短时长（秒）：比这更短，块在时间轴上就点不中、也拖不动。时间轴拖拽与面板输入共用这一个下界。 */
export const MIN_DUR = 0.1;
const round4 = (value: number): number => Math.round(value * 1e4) / 1e4;
const finite = (value: number, name: string): number => {
  if (!Number.isFinite(value)) throw new CoreEditError(`${name} 必须是有限数（${value}）`);
  return value;
};

/** 界面按「整体姿态」写一个关键帧时提供的快照；可以只给要动的通道。 */
export interface CorePoseSnapshot {
  readonly base?: Partial<CoreTransform>;
  readonly bones?: Readonly<Record<string, number>>;
}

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
  finite(localT, '关键帧时间');
  const dur = instance.existence.dur;
  if (localT < -T_EPS || localT > dur + T_EPS) {
    throw new CoreEditError(
      `关键帧时间 ${localT}s 不在实例 "${instance.id}" 的存在区间 [0, ${dur}] 内（关键帧相对出生时刻计）`,
    );
  }
  return round4(Math.min(Math.max(localT, 0), dur));
};

const upsertKey = (keys: readonly TrackKey[] | undefined, t: number, v: number, ease: CoreEase | undefined): TrackKey[] => {
  const list = keys === undefined ? [] : [...keys];
  const index = list.findIndex((key) => Math.abs(key.t - t) <= T_EPS);
  if (index >= 0) {
    const old = list[index] as TrackKey;
    const next: TrackKey = { ...old, v, ...(ease === undefined ? {} : { ease }) };
    list[index] = next;
    return list;
  }
  const next: TrackKey = { t, v, ...(ease === undefined ? {} : { ease }) };
  list.push(next);
  list.sort((a, b) => a.t - b.t);
  return list;
};

const cleanMotion = (motion: CoreMotion | undefined): CoreMotion | undefined => {
  if (motion === undefined) return undefined;
  const base: { x?: CoreTrack; y?: CoreTrack; rot?: CoreTrack; scale?: CoreTrack } = {};
  if (motion.base?.x !== undefined && motion.base.x.length > 0) base.x = motion.base.x;
  if (motion.base?.y !== undefined && motion.base.y.length > 0) base.y = motion.base.y;
  if (motion.base?.rot !== undefined && motion.base.rot.length > 0) base.rot = motion.base.rot;
  if (motion.base?.scale !== undefined && motion.base.scale.length > 0) base.scale = motion.base.scale;
  const bones: Record<string, CoreTrack> = {};
  for (const [bone, track] of Object.entries(motion.bones ?? {})) {
    if (track.length > 0) bones[bone] = track;
  }
  const hasBase = Object.keys(base).length > 0;
  const hasBones = Object.keys(bones).length > 0;
  if (!hasBase && !hasBones) return undefined;
  return { ...(hasBase ? { base } : {}), ...(hasBones ? { bones } : {}) };
};

/**
 * 在局部时刻 localT 写入姿态关键帧（没有该时刻就新建，已有就只改给出的通道）。
 *
 * `ease` 是这一帧到下一帧的过渡方式；更新已有帧时省略 ease 表示保留原来的 ease。
 * 一次写多路通道只是“同一个菱形关键帧”的批量落盘；底层仍是各通道独立的关键帧。
 */
export function writeCorePoseKey(
  input: ClipCore,
  instanceId: string,
  localT: number,
  pose: CorePoseSnapshot,
  ease?: CoreEase,
): ClipCore {
  const instance = findInstance(input, instanceId);
  const t = checkedLocalT(instance, localT);
  const hasBase = pose.base !== undefined && Object.keys(pose.base).length > 0;
  const hasBones = pose.bones !== undefined && Object.keys(pose.bones).length > 0;
  if (!hasBase && !hasBones) throw new CoreEditError('关键帧没有给出任何通道的值（base 与 bones 都是空的）');

  const motion: CoreMotion = { ...(instance.motion ?? {}) };
  if (pose.base !== undefined) {
    const oldBase = instance.motion?.base ?? {};
    const nextBase = { ...oldBase };
    for (const channel of ['x', 'y', 'rot', 'scale'] as const) {
      const value = pose.base[channel];
      if (value === undefined) continue;
      finite(value, `base.${channel}`);
      if (channel === 'scale' && !(value > 0)) throw new CoreEditError('scale 关键帧的值必须大于 0');
      nextBase[channel] = upsertKey(oldBase[channel], t, value, ease);
    }
    motion.base = nextBase;
  }
  if (pose.bones !== undefined) {
    const oldBones = instance.motion?.bones ?? {};
    const nextBones = { ...oldBones };
    for (const [bone, value] of Object.entries(pose.bones)) {
      if (bone.length === 0) throw new CoreEditError('骨 id 不能为空');
      finite(value, `pose.${bone}`);
      nextBones[bone] = upsertKey(oldBones[bone], t, value, ease);
    }
    motion.bones = nextBones;
  }

  return replaceInstance(input, { ...instance, motion: cleanMotion(motion) });
}

/**
 * 改实例的静态骨姿态（`pose`）：只给要改的骨；不改动任何关键帧轨道。
 *
 * 与 `patchCorePlacement` 成对：实例还没有关键帧时，基础姿态和骨角度都直接落在实例上（自由摆），
 * 点「打关键帧」再把两份静态姿态一起快照成第一帧。值为 0 的骨从 `pose` 里删掉，保持文件干净。
 */
export function patchCorePose(input: ClipCore, instanceId: string, patch: Readonly<Record<string, number>>): ClipCore {
  const instance = findInstance(input, instanceId);
  const next: Record<string, number> = { ...(instance.pose ?? {}) };
  let changed = false;
  for (const [bone, value] of Object.entries(patch)) {
    if (bone.length === 0) throw new CoreEditError('骨 id 不能为空');
    finite(value, `pose.${bone}`);
    changed = true;
    if (value === 0) delete next[bone];
    else next[bone] = value;
  }
  if (!changed) return input;
  const { pose: _drop, ...rest } = instance;
  if (Object.keys(next).length === 0) return replaceInstance(input, rest);
  return replaceInstance(input, { ...rest, pose: next });
}

/**
 * 改程序化素材实例的参数（`instance.spec`，静态构造参数，不涉及关键帧）。
 *
 * 只给要改的键；值必须是纯数据（null / 布尔 / 有限数 / 字符串 / 数组 / 朴素对象）。
 * 不要的键传 `undefined` 会从 spec 里删掉，回落到素材默认值。
 */
export function patchCoreSpec(input: ClipCore, instanceId: string, patch: Readonly<Record<string, unknown>>): ClipCore {
  const instance = findInstance(input, instanceId);
  const next: Record<string, unknown> = { ...(instance.spec ?? {}) };
  let changed = false;
  const check = (value: unknown, at: string, seen: Set<object>): void => {
    if (value === null || typeof value === 'boolean' || typeof value === 'string') return;
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new CoreEditError(`${at} 必须是有限数`);
      return;
    }
    if (typeof value !== 'object') throw new CoreEditError(`${at} 只能是纯数据（字符串 / 数字 / 布尔 / 数组 / 对象）`);
    const obj = value as object;
    if (seen.has(obj)) throw new CoreEditError(`${at} 不能循环引用`);
    seen.add(obj);
    if (Array.isArray(value)) {
      value.forEach((item, index) => check(item, `${at}[${index}]`, seen));
    } else {
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) throw new CoreEditError(`${at} 必须是朴素对象`);
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) check(item, `${at}.${key}`, seen);
    }
    seen.delete(obj);
  };
  for (const [key, value] of Object.entries(patch)) {
    if (key.length === 0) throw new CoreEditError('参数键不能为空');
    if (value === undefined) {
      if (Object.prototype.hasOwnProperty.call(next, key)) {
        delete next[key];
        changed = true;
      }
      continue;
    }
    check(value, `spec.${key}`, new Set());
    next[key] = value;
    changed = true;
  }
  if (!changed) return input;
  const { spec: _drop, ...rest } = instance;
  if (Object.keys(next).length === 0) return replaceInstance(input, rest);
  return replaceInstance(input, { ...rest, spec: next });
}

/**
 * 改实例的静态基础姿态（`placement`）：只给要改的通道；不创建也不改动任何关键帧轨道。
 *
 * 用于「这个实例一个关键帧都还没有」时的自由变换：没有键帧轨道可写，改动直接落在出生布局上，
 * 之后要开始做动画再点「打关键帧」记下第一帧。
 */
export function patchCorePlacement(input: ClipCore, instanceId: string, patch: Partial<CoreTransform>): ClipCore {
  const instance = findInstance(input, instanceId);
  const next: CoreTransform = { ...instance.placement };
  let changed = false;
  for (const channel of ['x', 'y', 'rot', 'scale'] as const) {
    const value = patch[channel];
    if (value === undefined) continue;
    finite(value, `placement.${channel}`);
    if (channel === 'scale' && !(value > 0)) throw new CoreEditError('基础姿态的 scale 必须大于 0');
    next[channel] = value;
    changed = true;
  }
  if (!changed) return input;
  return replaceInstance(input, { ...instance, placement: next });
}

/**
 * 改固有文字框的静态属性（内容 / 字号 / 颜色 / 字重 / 行高 / 对齐 / 框宽 / 最小框高）。
 *
 * 不改 placement、不改关键帧；文字框的宽度限制换行，高度只是下限，渲染时按内容自动拉高。
 */
export function patchCoreText(input: ClipCore, instanceId: string, patch: Partial<CoreText>): ClipCore {
  const instance = findInstance(input, instanceId);
  if (instance.text === undefined) {
    throw new CoreEditError(`实例 "${instanceId}" 不是文字框，没有文字属性`);
  }
  for (const [key, value] of Object.entries(patch)) {
    if (typeof value === 'number') finite(value, `text.${key}`);
  }
  const parsed = CoreTextSchema.safeParse({ ...instance.text, ...patch });
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new CoreEditError(first ? `${first.path.join('.') || 'text'}：${first.message}` : '文字属性不合法');
  }
  return replaceInstance(input, { ...instance, text: parsed.data });
}

/**
 * 改固有卡片的静态属性（宽高 / 圆角 / 填充 / 描边）。
 *
 * 卡片宽高是独立的局部尺寸（xy 自由拉伸），不改 placement / 旋转 / 关键帧；渲染时围绕实例中心铺开。
 */
export function patchCoreCard(input: ClipCore, instanceId: string, patch: Partial<CoreCard>): ClipCore {
  const instance = findInstance(input, instanceId);
  if (instance.card === undefined) {
    throw new CoreEditError(`实例 "${instanceId}" 不是卡片，没有卡片属性`);
  }
  for (const [key, value] of Object.entries(patch)) {
    if (typeof value === 'number') finite(value, `card.${key}`);
  }
  // fillOpacity 是新口径；旧调用方传 fillTransparent 时折算成 0/1 并清掉旧字段，避免两个来源打架。
  const base: Partial<CoreCard> = { ...instance.card };
  const normalized: Partial<CoreCard> = { ...patch };
  if ('fillOpacity' in patch) {
    delete base.fillTransparent;
  } else if ('fillTransparent' in patch) {
    if (patch.fillTransparent !== undefined) normalized.fillOpacity = patch.fillTransparent ? 0 : 1;
    delete normalized.fillTransparent;
    delete base.fillTransparent;
  }
  // 滑块是整数百分比，1 - pct/100 会带浮点尾数；落盘前收成 4 位小数。
  if (normalized.fillOpacity !== undefined) {
    normalized.fillOpacity = Math.round(normalized.fillOpacity * 10000) / 10000;
  }
  const parsed = CoreCardSchema.safeParse({ ...base, ...normalized });
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new CoreEditError(first ? `${first.path.join('.') || 'card'}：${first.message}` : '卡片属性不合法');
  }
  return replaceInstance(input, { ...instance, card: parsed.data });
}

/**
 * 把一个整体关键帧从 fromT 拖到 toT（移动所有恰好落在 fromT 的通道关键帧）。
 *
 * 只改时间不改值：两帧变三帧时，中间那帧左右两段的时长一起变；不能越过相邻关键帧。
 */
export function moveCorePoseKey(input: ClipCore, instanceId: string, fromT: number, toT: number): ClipCore {
  const instance = findInstance(input, instanceId);
  const from = round4(finite(fromT, '原关键帧时间'));
  const to = round4(checkedLocalT(instance, toT));
  if (Math.abs(to - from) <= T_EPS) return input;

  let moved = 0;
  const moveTrack = (track: CoreTrack): CoreTrack => {
    const index = track.findIndex((key) => Math.abs(key.t - from) <= T_EPS);
    if (index < 0) return track;
    const prev = track[index - 1];
    const next = track[index + 1];
    if (prev !== undefined && to <= prev.t + T_EPS) {
      throw new CoreEditError(`关键帧不能越过前一个关键帧（目标 ${to}s 撞到 ${prev.t}s）`);
    }
    if (next !== undefined && to >= next.t - T_EPS) {
      throw new CoreEditError(`关键帧不能越过下一个关键帧（目标 ${to}s 撞到 ${next.t}s）`);
    }
    moved += 1;
    return track
      .map((key, i) => (i === index ? { ...key, t: to } : key))
      .sort((a, b) => a.t - b.t);
  };

  const oldMotion = instance.motion;
  let nextMotion = oldMotion;
  if (oldMotion !== undefined) {
    const oldBase = oldMotion.base;
    let nextBase: NonNullable<CoreMotion['base']> | undefined;
    if (oldBase !== undefined) {
      nextBase = { ...oldBase };
      for (const channel of ['x', 'y', 'rot', 'scale'] as const) {
        const track = oldBase[channel];
        if (track !== undefined) nextBase[channel] = moveTrack(track);
      }
    }
    let nextBones: Record<string, CoreTrack> | undefined;
    if (oldMotion.bones !== undefined) {
      nextBones = { ...oldMotion.bones };
      for (const bone of Object.keys(oldMotion.bones)) {
        const track = oldMotion.bones[bone];
        if (track !== undefined) nextBones[bone] = moveTrack(track);
      }
    }
    nextMotion = {
      ...(nextBase === undefined ? {} : { base: nextBase }),
      ...(nextBones === undefined ? {} : { bones: nextBones }),
    };
  }
  if (moved === 0) throw new CoreEditError(`实例 "${instanceId}" 在 t=${from}s 没有关键帧`);
  return replaceInstance(input, { ...instance, motion: cleanMotion(nextMotion) });
}

/** 删掉局部时刻 t 上的整体关键帧（所有落在该时刻的通道关键帧一起删）。 */
export function removeCorePoseKey(input: ClipCore, instanceId: string, t: number): ClipCore {
  const instance = findInstance(input, instanceId);
  const target = round4(finite(t, '关键帧时间'));
  let removed = 0;
  const strip = (track: CoreTrack): CoreTrack =>
    track.filter((key) => {
      if (Math.abs(key.t - target) <= T_EPS) {
        removed += 1;
        return false;
      }
      return true;
    });
  const oldMotion = instance.motion;
  let nextMotion = oldMotion;
  if (oldMotion !== undefined) {
    const oldBase = oldMotion.base;
    let nextBase: NonNullable<CoreMotion['base']> | undefined;
    if (oldBase !== undefined) {
      nextBase = { ...oldBase };
      for (const channel of ['x', 'y', 'rot', 'scale'] as const) {
        const track = oldBase[channel];
        if (track !== undefined) nextBase[channel] = strip(track);
      }
    }
    let nextBones: Record<string, CoreTrack> | undefined;
    if (oldMotion.bones !== undefined) {
      nextBones = {};
      for (const [bone, track] of Object.entries(oldMotion.bones)) {
        nextBones[bone] = strip(track);
      }
    }
    nextMotion = {
      ...(nextBase === undefined ? {} : { base: nextBase }),
      ...(nextBones === undefined ? {} : { bones: nextBones }),
    };
  }
  if (removed === 0) throw new CoreEditError(`实例 "${instanceId}" 在 t=${target}s 没有关键帧`);
  return replaceInstance(input, { ...instance, motion: cleanMotion(nextMotion) });
}

export interface CoreExistencePatch {
  readonly at?: number;
  readonly dur?: number;
}

const fadeLabel = (side: 'enter' | 'exit'): string => (side === 'enter' ? '渐入' : '渐出');

/**
 * 渐入 + 渐出必须能放进存在时长里：同一时刻只能属于一段斜坡，
 * 两段加起来超过寿命就是"还没淡入完就开始淡出"。
 */
const assertFadesDoNotOverlap = (existence: CoreExistence): void => {
  const enter = existence.enter;
  const exit = existence.exit;
  if (enter === undefined || exit === undefined) return;
  if (enter.dur + exit.dur > existence.dur + 1e-9) {
    throw new CoreEditError(
      `渐入 ${enter.dur}s + 渐出 ${exit.dur}s 超过了存在时长 ${existence.dur}s：两段会重叠（还没淡入完就开始淡出）`,
    );
  }
};

/**
 * 改存在区间。关键帧是相对时间，所以：
 *   - 只改 `at`（整体挪存在块）：关键帧原样跟随，不做任何改写；
 *   - 改 `dur`：缩短时若有关键帧越界直接拒绝（不静默删数据），渐入/渐出也不能长过新寿命。
 */
export function patchCoreExistence(input: ClipCore, instanceId: string, patch: CoreExistencePatch): ClipCore {
  const instance = findInstance(input, instanceId);
  const nextAt = patch.at === undefined ? instance.existence.at : round4(finite(patch.at, '存在起点'));
  const nextDur = patch.dur === undefined ? instance.existence.dur : round4(finite(patch.dur, '存在时长'));
  if (nextAt < 0) throw new CoreEditError(`存在起点不能为负（${nextAt}）`);
  if (!(nextDur > 0)) throw new CoreEditError(`存在时长必须大于 0（${nextDur}）`);
  if (nextDur < MIN_DUR - T_EPS) {
    throw new CoreEditError(`存在时长 ${nextDur}s 太短：最短 ${MIN_DUR}s（再短块在时间轴上就点不中了）`);
  }
  if (nextAt + nextDur > input.duration + 1e-9) {
    throw new CoreEditError(`实例 "${instanceId}" 活到 ${nextAt + nextDur}s，超出片段时长 ${input.duration}s`);
  }
  const existence: CoreExistence = { ...instance.existence, at: nextAt, dur: nextDur };
  for (const side of ['enter', 'exit'] as const) {
    const fade = existence[side];
    if (fade !== undefined && fade.dur > nextDur + 1e-9) {
      throw new CoreEditError(`${fadeLabel(side)}时长 ${fade.dur}s 超过了新的存在时长 ${nextDur}s`);
    }
  }
  assertFadesDoNotOverlap(existence);
  const maxKey = coreMaxKeyTime(instance);
  if (maxKey !== null && maxKey > nextDur + T_EPS) {
    throw new CoreEditError(
      `新的存在时长 ${nextDur}s 会把 t=${maxKey}s 的关键帧挤出存在区间：先删掉越界关键帧再缩短`,
    );
  }
  const next: ClipInstance = { ...instance, existence };
  const lane = instance.existence.lane;
  if (lane !== undefined) {
    const nextEnd = nextAt + nextDur;
    for (const other of input.instances) {
      if (other.id === instanceId || other.existence.lane !== lane) continue;
      const otherStart = other.existence.at;
      const otherEnd = otherStart + other.existence.dur;
      if (nextAt < otherEnd - T_EPS && otherStart < nextEnd - T_EPS) {
        throw new CoreEditError(
          `同一轨道在 ${otherStart.toFixed(2)}–${otherEnd.toFixed(2)}s 已经有「${other.id}」了：错开时间、改到别的轨道，或先缩短它`,
        );
      }
    }
  }
  return replaceInstance(input, next);
}

/** 供调用方/测试确认：当前实例的关键帧局部时刻（升序并集）。 */
export { coreKeyTimes };

/**
 * 改存在块两端的渐入 / 渐出（`dur = null` 表示去掉这一端）。
 *
 * 只改 alpha 通道，不碰关键帧与出生布局：渐入渐出是"存在"这件事的两端过渡，
 * 与姿态轨道互不覆盖。`opacity` 不给时保持 schema 缺省（渐入 0→1、渐出 1→0）。
 */
export function patchCoreFade(
  input: ClipCore,
  instanceId: string,
  side: 'enter' | 'exit',
  dur: number | null,
  opacity?: readonly [number, number],
): ClipCore {
  const instance = findInstance(input, instanceId);
  const nextFade: Record<string, unknown> = { ...instance.existence };
  if (dur === null) {
    delete nextFade[side];
  } else {
    const value = round4(finite(dur, side === 'enter' ? '渐入时长' : '渐出时长'));
    if (!(value > 0)) throw new CoreEditError(`${fadeLabel(side)}时长必须大于 0（要用 0 就去掉这一端）`);
    if (value > instance.existence.dur + 1e-9) {
      throw new CoreEditError(`${fadeLabel(side)}时长 ${value}s 超过了存在时长 ${instance.existence.dur}s`);
    }
    const fade: { dur: number; opacity?: [number, number] } = { dur: value };
    if (opacity !== undefined) {
      fade.opacity = [opacity[0], opacity[1]];
    } else if (instance.existence[side]?.opacity !== undefined) {
      fade.opacity = instance.existence[side]!.opacity;
    }
    nextFade[side] = fade;
  }
  const existence = nextFade as ClipInstance['existence'];
  assertFadesDoNotOverlap(existence);
  const next: ClipInstance = { ...instance, existence };
  return replaceInstance(input, next);
}

/**
 * 改片段时长（`ClipCore.duration`）。
 *
 * 只允许缩到"仍然包得住所有实例与出口渐出"的长度：再短就会把在场上的实例或渐出拦腰截断，
 * 直接拒绝并说清是谁越界，不静默挪数据。
 */
export function patchClipDuration(input: ClipCore, duration: number): ClipCore {
  const next = round4(finite(duration, '片段时长'));
  if (!(next > 0)) throw new CoreEditError(`片段时长必须大于 0（${next}）`);
  for (const instance of input.instances) {
    const end = round4(instance.existence.at + instance.existence.dur);
    if (end > next + 1e-9) throw new CoreEditError(`片段时长 ${next}s 会让实例 "${instance.id}"（活到 ${end}s）越界：先缩短或挪走它，再缩片段`);
  }
  const audioOver = clipAudioOverflow(next, input.audio);
  if (audioOver !== null) throw new CoreEditError(`片段时长 ${next}s 会让子轨音频 "${audioOver.id}"（到 ${round4(audioOver.end)}s）越界：先缩短或挪走它，再缩片段`);
  const lastCam = cameraKeyTimes(input).at(-1);
  if (lastCam !== undefined && lastCam > next + 1e-9) throw new CoreEditError(`片段时长 ${next}s 会把镜头关键帧 t=${lastCam}s 挤出片段：先删掉或前移它，再缩片段`);
  if (input.exit.kind === 'fade' && input.exit.dur > next + 1e-9) throw new CoreEditError(`片段时长 ${next}s 比出口渐出 ${input.exit.dur}s 还短：先缩短出口渐出`);
  return { ...input, duration: next };
}

export type CoreClipExit = ClipCore['exit'];

/** 改片段出口：切（`cut`）或渐出（`fade` + 时长）。渐出时长必须 > 0 且不超过片段时长。 */
export function patchClipExit(input: ClipCore, exit: CoreClipExit): ClipCore {
  if (exit.kind === 'cut') return { ...input, exit: { kind: 'cut' } };
  const dur = round4(finite(exit.dur, '出口渐出时长'));
  if (!(dur > 0)) throw new CoreEditError(`出口渐出时长必须大于 0（${dur}）`);
  if (dur > input.duration + 1e-9) {
    throw new CoreEditError(`出口渐出 ${dur}s 超过了片段时长 ${input.duration}s`);
  }
  return { ...input, exit: { kind: 'fade', dur } };
}

/**
 * 改局部时刻 t 这个整体关键帧的 ease（作用于「t → 下一帧」这一段过渡）。
 *
 * 同一时刻所有通道的关键帧一起改（界面把它当一个菱形）；`linear` 是缺省值，
 * 写成 `linear` 就把 ease 字段删掉，文件里不留冗余。t 上没有关键帧直接拒绝。
 */
export function setCoreKeyEase(input: ClipCore, instanceId: string, localT: number, ease: CoreEase): ClipCore {
  const instance = findInstance(input, instanceId);
  const target = round4(finite(localT, '关键帧时间'));
  const old = instance.motion;
  if (old === undefined) throw new CoreEditError(`实例 "${instanceId}" 没有关键帧`);
  let changed = 0;
  const retag = (track: CoreTrack): CoreTrack =>
    track.map((key) => {
      if (Math.abs(key.t - target) > T_EPS) return key;
      changed += 1;
      // 只保留 t / v 再按需写 ease：linear 不带 ease 字段（schema 的缺省语义）。
      return ease === 'linear' ? { t: key.t, v: key.v } : { t: key.t, v: key.v, ease };
    });
  let nextBase: NonNullable<CoreMotion['base']> | undefined;
  if (old.base !== undefined) {
    nextBase = { ...old.base };
    for (const channel of ['x', 'y', 'rot', 'scale'] as const) {
      const track = old.base[channel];
      if (track !== undefined) nextBase[channel] = retag(track);
    }
  }
  let nextBones: Record<string, CoreTrack> | undefined;
  if (old.bones !== undefined) {
    nextBones = {};
    for (const [bone, track] of Object.entries(old.bones)) nextBones[bone] = retag(track);
  }
  if (changed === 0) throw new CoreEditError(`实例 "${instanceId}" 在 t=${target}s 没有关键帧`);
  const nextMotion: CoreMotion = {
    ...(nextBase === undefined ? {} : { base: nextBase }),
    ...(nextBones === undefined ? {} : { bones: nextBones }),
  };
  return replaceInstance(input, { ...instance, motion: cleanMotion(nextMotion) });
}

// ---------------------------------------------------------------------------
// 片段级镜头（camera）：静态机位 + 关键帧轨道，时间都是 clip 内绝对秒。
// 不改任何实例；镜头在画布上独立存在，可聚焦任意块 / 跨块摇动。
// ---------------------------------------------------------------------------

function checkedCameraPose(pose: CameraPose): CameraPose {
  finite(pose.cx, '镜头 cx');
  finite(pose.cy, '镜头 cy');
  finite(pose.zoom, '镜头 zoom');
  if (!(pose.zoom > 0)) throw new CoreEditError(`镜头 zoom 必须大于 0（收到 ${pose.zoom}）`);
  if (pose.zoom > 120) throw new CoreEditError(`镜头 zoom 不能超过 120（收到 ${pose.zoom}）`);
  return { cx: pose.cx, cy: pose.cy, zoom: pose.zoom };
}

const checkedCameraT = (clip: ClipCore, t: number): number => {
  const value = round4(finite(t, '镜头关键帧时间'));
  if (value < -T_EPS || value > clip.duration + T_EPS) {
    throw new CoreEditError(`镜头关键帧时间 ${value}s 不在片段 [0, ${clip.duration}] 内`);
  }
  return Math.min(Math.max(value, 0), clip.duration);
};

/** 改静态机位（不创建、不改动任何镜头关键帧；没有镜头时新建 `camera` 字段）。 */
export function setCoreCameraStatic(input: ClipCore, pose: CameraPose): ClipCore {
  const next = checkedCameraPose(pose);
  const old = input.camera;
  const camera = old === undefined ? next : { ...old, ...next };
  return { ...input, camera };
}

/**
 * 在 clip 内绝对时刻 t 写入一颗镜头关键帧（没有就新建，已有就改 cx/cy/zoom）。
 *
 * `ease` 是这一刻到下一颗镜头帧的过渡；更新已有帧时省略 ease 表示保留原值。
 * 首颗镜头帧之前 / 末颗之后由求值端保持端点机位。
 */
export function writeCoreCameraKey(input: ClipCore, t: number, pose: CameraPose, ease?: CoreEase): ClipCore {
  const time = checkedCameraT(input, t);
  const p = checkedCameraPose(pose);
  const old = input.camera;
  const base: NonNullable<ClipCore['camera']> = old ?? p;
  const keys: CoreCameraKey[] = old?.keys === undefined ? [] : [...old.keys];
  const index = keys.findIndex((key) => Math.abs(key.t - time) <= T_EPS);
  if (index >= 0) {
    const prev = keys[index] as CoreCameraKey;
    keys[index] = { ...prev, cx: p.cx, cy: p.cy, zoom: p.zoom, ...(ease === undefined ? {} : { ease }) };
  } else {
    keys.push({ t: time, cx: p.cx, cy: p.cy, zoom: p.zoom, ...(ease === undefined ? {} : { ease }) });
    keys.sort((a, b) => a.t - b.t);
  }
  return { ...input, camera: { cx: base.cx, cy: base.cy, zoom: base.zoom, keys } };
}

/** 把镜头关键帧从 fromT 拖到 toT（不能越过相邻镜头帧）。 */
export function moveCoreCameraKey(input: ClipCore, fromT: number, toT: number): ClipCore {
  const from = round4(finite(fromT, '原镜头关键帧时间'));
  const to = checkedCameraT(input, toT);
  const camera = input.camera;
  const keys = camera?.keys;
  if (camera === undefined || keys === undefined) throw new CoreEditError('这个片段还没有镜头关键帧');
  const index = keys.findIndex((key) => Math.abs(key.t - from) <= T_EPS);
  if (index < 0) throw new CoreEditError(`镜头在 t=${from}s 没有关键帧`);
  if (Math.abs(to - from) <= T_EPS) return input;
  const prev = keys[index - 1];
  const next = keys[index + 1];
  if (prev !== undefined && to <= prev.t + T_EPS) {
    throw new CoreEditError(`镜头关键帧不能越过前一个镜头帧（目标 ${to}s 撞到 ${prev.t}s）`);
  }
  if (next !== undefined && to >= next.t - T_EPS) {
    throw new CoreEditError(`镜头关键帧不能越过下一个镜头帧（目标 ${to}s 撞到 ${next.t}s）`);
  }
  const moved = keys.map((key, i) => (i === index ? { ...key, t: to } : key)).sort((a, b) => a.t - b.t);
  return { ...input, camera: { ...camera, keys: moved } };
}

/** 删掉 clip 时刻 t 的镜头关键帧。 */
export function removeCoreCameraKey(input: ClipCore, t: number): ClipCore {
  const target = round4(finite(t, '镜头关键帧时间'));
  const camera = input.camera;
  const keys = camera?.keys;
  if (camera === undefined || keys === undefined) throw new CoreEditError('这个片段还没有镜头关键帧');
  const nextKeys = keys.filter((key) => Math.abs(key.t - target) > T_EPS);
  if (nextKeys.length === keys.length) throw new CoreEditError(`镜头在 t=${target}s 没有关键帧`);
  const { keys: _drop, ...base } = camera;
  return { ...input, camera: nextKeys.length === 0 ? base : { ...camera, keys: nextKeys } };
}

/** 改 clip 时刻 t 的镜头关键帧到下一帧的 ease（linear 缺省不写 ease）。 */
export function setCoreCameraKeyEase(input: ClipCore, t: number, ease: CoreEase): ClipCore {
  const target = round4(finite(t, '镜头关键帧时间'));
  const camera = input.camera;
  const keys = camera?.keys;
  if (camera === undefined || keys === undefined) throw new CoreEditError('这个片段还没有镜头关键帧');
  let changed = false;
  const nextKeys = keys.map((key) => {
    if (Math.abs(key.t - target) > T_EPS) return key;
    changed = true;
    return ease === 'linear'
      ? { t: key.t, cx: key.cx, cy: key.cy, zoom: key.zoom }
      : { t: key.t, cx: key.cx, cy: key.cy, zoom: key.zoom, ease };
  });
  if (!changed) throw new CoreEditError(`镜头在 t=${target}s 没有关键帧`);
  return { ...input, camera: { ...camera, keys: nextKeys } };
}
// 程序化实例的控制面纯函数：默认值合并、拖拽写属性、动作表达式求值与烘焙、采样。
// 平台只认 PropertyDefs / PropertyBinding / ActionWrap；具体素材内部是什么与这里无关。
import type {
  ActionBake,
  ActionWrap,
  PropertyBinding,
  PropertyDefs,
  PropertySpec,
} from '../contract/types.ts';
import type { CoreTrack, TrackKey } from '../contract/schema/clip-core.ts';
import round4 from './round.ts';
import { sampleKeyed } from './sample.ts';
import { clamp01, lerp } from './time.ts';

type DragBinding = Extract<PropertyBinding, { event: 'drag' }>;

/** 属性当前值 = 声明默认值 ← 实例覆盖（只收已声明的有限数值）。 */
export function resolvePropertyDefaults(
  properties: PropertyDefs,
  override?: Readonly<Record<string, number>>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, spec] of Object.entries(properties)) {
    const candidate = override?.[id];
    out[id] = typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : spec.default;
  }
  return out;
}

/** 按属性声明的 min/max 夹紧并归一到四位小数。 */
export function clampPropertyValue(spec: PropertySpec, value: number): number {
  const clamped = Math.min(spec.max ?? Number.POSITIVE_INFINITY, Math.max(spec.min ?? Number.NEGATIVE_INFINITY, value));
  return round4(clamped);
}

/** 拖拽：指针位移乘 scale 累加到绑定属性；未绑定属性原样保留。 */
export function applyDragBinding(
  binding: DragBinding,
  current: Readonly<Record<string, number>>,
  dx: number,
  dy: number,
  properties?: PropertyDefs,
): Record<string, number> {
  const next: Record<string, number> = { ...current };
  for (const [id, link] of Object.entries(binding.props)) {
    const prop = properties?.[id];
    const base = current[id] ?? prop?.default ?? 0;
    const raw = base + (link.axis === 'y' ? dy : dx) * link.scale;
    const lo = link.min ?? prop?.min ?? Number.NEGATIVE_INFINITY;
    const hi = link.max ?? prop?.max ?? Number.POSITIVE_INFINITY;
    next[id] = round4(Math.min(hi, Math.max(lo, raw)));
  }
  return next;
}

/** 求值一次动作表达式：t 夹到 [0,1]，输出必须覆盖全部 writes 且不含额外键。 */
export function evalAction(
  action: ActionWrap,
  t: number,
  base: Readonly<Record<string, number>>,
): Record<string, number> {
  const raw = action.expr(clamp01(t), { ...base });
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`动作 "${action.id}" 的 expr 必须返回属性对象`);
  }
  const out: Record<string, number> = {};
  for (const key of Object.keys(raw)) {
    if (!action.writes.includes(key)) {
      throw new Error(`动作 "${action.id}" 返回了未声明写入的属性 "${key}"（writes: ${action.writes.join(', ')}）`);
    }
  }
  for (const id of action.writes) {
    const value = (raw as Record<string, unknown>)[id];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`动作 "${action.id}" 在 t=${t.toFixed(3)} 没给出属性 "${id}" 的有限数`);
    }
    out[id] = value;
  }
  return out;
}

/** 按项目帧率把动作表达式采样成普通关键帧轨道（首尾端点都采；改 dur 重烘即可拉伸）。 */
export function bakeAction(
  action: ActionWrap,
  base: Readonly<Record<string, number>>,
  fps: number,
  dur: number = action.dur,
): ActionBake {
  if (!(dur > 0) || !Number.isFinite(dur)) throw new Error(`动作 "${action.id}" 的 dur 必须是正有限数`);
  if (!(fps > 0) || !Number.isFinite(fps)) throw new Error(`烘焙帧率必须是正有限数：${fps}`);
  const steps = Math.max(1, Math.round(dur * fps));
  const tracks: Record<string, CoreTrack> = {};
  for (const id of action.writes) tracks[id] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const keyT = i === steps ? round4(dur) : round4((i * dur) / steps);
    const values = evalAction(action, t, base);
    for (const id of action.writes) {
      tracks[id]?.push({ t: keyT, v: round4(values[id] ?? 0) });
    }
  }
  return { actionId: action.id, dur: round4(dur), fps, frames: steps + 1, tracks };
}

/** 在局部时刻 t 采一组属性轨道（线性关键帧）；没有轨道的属性回落到 base。 */
export function sampleActionTracks(
  tracks: Readonly<Record<string, CoreTrack>> | undefined,
  base: Readonly<Record<string, number>>,
  localT: number,
): Record<string, number> {
  const out: Record<string, number> = { ...base };
  if (tracks === undefined) return out;
  for (const [id, keys] of Object.entries(tracks)) {
    if (keys.length === 0) continue;
    const fallback = base[id] ?? 0;
    const value = sampleKeyed<TrackKey, number>(keys, localT, (key) => key.v, (from, to, p) => lerp(from, to, p));
    out[id] = round4(value);
  }
  return out;
}
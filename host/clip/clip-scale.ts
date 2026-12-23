// 时间轴 / 画布的像素换算（纯函数，单测直接量）。
//
// 两条铁律：
//  1. 时间轴：**块宽 = 时长 × pxPerSec**，没有"最短宽度"垫宽。看到的长度就是它活的那段时间。
//  2. 画布：**坐标原点 = 画幅左上角，实例 x/y = 包围盒中心**；rot / scale 绕中心，
//     不是绕原型 (0,0)——原型几何可能离原点几千像素，绕它转会把实例甩出画幅。
import type { ClipInstance } from '../../contract/schema/clip-core.ts';
import { coreKeyTimes } from '../../contract/core-motion.ts';

export const clamp = (value: number, lo: number, hi: number): number => Math.min(Math.max(value, lo), hi);

export const TICK_CANDIDATES = [
  0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600,
] as const;

/** 刻度间隔：保证相邻标签至少 `spacing` px（默认 56），太挤就退到更大的步长。 */
export function tickStepFor(pps: number, spacing = 56): number {
  for (const step of TICK_CANDIDATES) {
    if (step * pps >= spacing) return step;
  }
  const largest = TICK_CANDIDATES[TICK_CANDIDATES.length - 1] as number;
  const multiple = Math.ceil(spacing / Math.max(pps * largest, 1e-9));
  return largest * Math.max(1, multiple);
}

/** `[from, to]` 窗口内、0 到 duration 之间的刻度时刻（含段尾；`duration` 不整步长时最后补一条）。 */
export function ticksOf(duration: number, step: number, from = 0, to = duration): number[] {
  const out: number[] = [];
  if (!(step > 0) || !(duration > 0)) return [0];
  const start = Math.ceil((Math.max(0, from) - 1e-9) / step);
  const end = Math.min(duration, Math.max(0, to));
  for (let index = Math.max(0, start); index * step <= end + 1e-9; index += 1) {
    out.push(Math.round(index * step * 1000) / 1000);
  }
  const last = out[out.length - 1] as number | undefined;
  if (from <= duration && to >= duration && (last === undefined || duration - last > 1e-6)) {
    out.push(Math.round(duration * 1000) / 1000);
  }
  return out;
}

/** 时间 → 像素（内容区左缘为 0）。 */
export const xOf = (t: number, pps: number): number => t * pps;

/** 像素 → 时间。 */
export const tOf = (x: number, pps: number): number => x / pps;

export interface BlockGeometry {
  /** 块左缘 px。 */
  readonly left: number;
  /** 块宽 px（= 存在时长 × pps）。 */
  readonly width: number;
  /** 渐入段宽 px。 */
  readonly enterW: number;
  /** 渐出段宽 px。 */
  readonly exitW: number;
  /** 关键帧的局部时刻（秒）。 */
  readonly keyTimes: readonly number[];
  /** 关键帧在块内的 x（px，相对块左缘）。 */
  readonly keys: readonly number[];
}

/** 一个实例在时间轴上的几何：存在块 + 两端渐变段 + 块内关键帧。 */
export function blockOf(instance: ClipInstance, pps: number): BlockGeometry {
  const { at, dur, enter, exit } = instance.existence;
  const keyTimes = coreKeyTimes(instance);
  return {
    left: xOf(at, pps),
    width: xOf(dur, pps),
    enterW: enter === undefined ? 0 : xOf(enter.dur, pps),
    exitW: exit === undefined ? 0 : xOf(exit.dur, pps),
    keyTimes,
    keys: keyTimes.map((t) => xOf(t, pps)),
  };
}

/** 画布里的世界→屏幕换算（`ox/oy` 是画幅原点在画布里的像素位置）。 */
export interface View {
  readonly scale: number;
  readonly ox: number;
  readonly oy: number;
}

export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

export interface WorldBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 把输出画幅等比塞进画布（四周留 `pad`）。 */
export function fitOf(canvasW: number, canvasH: number, outW: number, outH: number, pad = 24): View {
  if (!(canvasW > 0) || !(canvasH > 0) || !(outW > 0) || !(outH > 0)) return { scale: 1, ox: 0, oy: 0 };
  const scale = Math.min((canvasW - pad * 2) / outW, (canvasH - pad * 2) / outH);
  const k = scale > 0 ? scale : 0.0001;
  return { scale: k, ox: (canvasW - outW * k) / 2, oy: (canvasH - outH * k) / 2 };
}

/** 把一个世界矩形（如某个实例的包围盒）等比放大到画布中央，四周留 `pad`。 */
export function fitToBox(box: WorldBox, canvasW: number, canvasH: number, pad: number): View {
  const w = Math.max(box.w, 1e-6);
  const h = Math.max(box.h, 1e-6);
  const raw = Math.min((canvasW - pad * 2) / w, (canvasH - pad * 2) / h);
  const scale = clamp(raw > 0 ? raw : 0.0001, 0.01, 24);
  return {
    scale,
    ox: canvasW / 2 - (box.x + box.w / 2) * scale,
    oy: canvasH / 2 - (box.y + box.h / 2) * scale,
  };
}

/** 以画布内某点 `(sx, sy)` 为锚缩放（锚下的世界点不跑）。 */
export function zoomAt(view: View, sx: number, sy: number, factor: number, min = 0.01, max = 24): View {
  const scale = clamp(view.scale * factor, min, max);
  const k = scale / view.scale;
  return { scale, ox: sx - (sx - view.ox) * k, oy: sy - (sy - view.oy) * k };
}

export const toScreen = (point: ScreenPoint, view: View): ScreenPoint => ({
  x: view.ox + point.x * view.scale,
  y: view.oy + point.y * view.scale,
});

export const toWorld = (point: ScreenPoint, view: View): ScreenPoint => ({
  x: (point.x - view.ox) / view.scale,
  y: (point.y - view.oy) / view.scale,
});

export interface Pose {
  readonly x: number;
  readonly y: number;
  readonly rot: number;
  readonly scale: number;
}

const turn = (x: number, y: number, rot: number): ScreenPoint => {
  const rad = (rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
};

/**
 * 原型局部点 → 屏幕点。世界点 = 中心 + R(rot) · scale · (局部点 − 局部中心)；
 * `center` 是原型静息包围盒中心（`measureFig` 的盒中心）。
 */
export function projectPoint(point: ScreenPoint, base: Pose, center: ScreenPoint, view: View): ScreenPoint {
  const rx = (point.x - center.x) * base.scale;
  const ry = (point.y - center.y) * base.scale;
  const r = turn(rx, ry, base.rot);
  return toScreen({ x: base.x + r.x, y: base.y + r.y }, view);
}

/** 屏幕点 → 原型局部点（`projectPoint` 的逆，画布点选取用）。 */
export function unprojectPoint(point: ScreenPoint, base: Pose, center: ScreenPoint, view: View): ScreenPoint {
  const w = toWorld(point, view);
  const r = turn(w.x - base.x, w.y - base.y, -base.rot);
  return { x: center.x + r.x / base.scale, y: center.y + r.y / base.scale };
}

/**
 * `drawFig` 的落点：它按 `translate(at) → scale → rotate` 画原型局部点，
 * 要得到"绕包围盒中心转/缩"，传 `at = 中心 − R(rot)·(scale·局部中心)`。
 */
export function drawOrigin(base: Pose, center: ScreenPoint): ScreenPoint {
  const r = turn(center.x * base.scale, center.y * base.scale, base.rot);
  return { x: base.x - r.x, y: base.y - r.y };
}

/** 一个局部盒经过实例基础变换后的世界 AABB（fit 实例、选中框范围用）。 */
export function worldBoxOf(box: WorldBox, base: Pose, center: ScreenPoint): WorldBox {
  const corners: ScreenPoint[] = [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h },
    { x: box.x, y: box.y + box.h },
  ];
  const pts = corners.map((p) => {
    const r = turn((p.x - center.x) * base.scale, (p.y - center.y) * base.scale, base.rot);
    return { x: base.x + r.x, y: base.y + r.y };
  });
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
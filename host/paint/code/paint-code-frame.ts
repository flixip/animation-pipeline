// 画一帧程序化实例预览：沿用几何实例的画布底座（网格 / 坐标轴 / 平移缩放）+
// 实例基础变换 + 1920×1080 画框 + 蓝色虚线 bbox；透明处能直接看见背景网格。
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { ActionParams, Box, InstanceView, Material } from '../../../contract/types.ts';
import { world } from '../../../contract/types.ts';
import { contextRaster } from '../../components/canvas/raster2d.ts';
import { drawBackdrop } from '../canvas/backdrop.ts';
import { fitOf } from '../canvas/paint-geom.ts';
import type { Fit } from '../canvas/paint-geom.ts';
import { CODE_FRAME_H, CODE_FRAME_W } from './paint-code-object.ts';
import type { PaintCodeObjectState } from './paint-code-object.ts';
import { BBOX_HANDLES, rotateHandlePoint } from './paint-code-bbox.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;
const FALLBACK_BOX: Box = { x: 0, y: 0, w: 400, h: 300 };
const DEG = Math.PI / 180;

export interface PaintCodeFrameInfo {
  readonly box: Box;
  /** 当前实际使用的画布视角（适配或用户平移 / 缩放后的）。 */
  readonly cam: Fit;
  readonly object: PaintCodeObjectState;
}

export interface PaintCodeLocalPoint {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly inside: boolean;
}

const baseView = (proto: CodeProto, props: Readonly<Record<string, number>>, state: ActionParams): InstanceView => ({
  id: 'paint-code-preview',
  proto: proto.kind,
  at: world(0, 0),
  structure: {},
  content: {},
  box: FALLBACK_BOX,
  scale: 1,
  rot: 0,
  alpha: 1,
  focus: 0,
  depth: 1,
  z: 0,
  spec: proto.spec ?? {},
  time: 0,
  props,
  state,
});

/** 与几何实例同一套 fit：画布适配整个 1920×1080 画框。 */
export function codeFrameFit(size: { readonly w: number; readonly h: number }): Fit {
  return fitOf({ x: 0, y: 0, w: CODE_FRAME_W, h: CODE_FRAME_H }, size.w, size.h);
}

function measureBox(proto: CodeProto, material: Material | null, props: Readonly<Record<string, number>>, state: ActionParams): Box {
  if (material === null || material.measure === undefined) return FALLBACK_BOX;
  try {
    return material.measure(baseView(proto, props, state));
  } catch {
    return FALLBACK_BOX;
  }
}

function toScreen(worldX: number, worldY: number, cam: Fit): { x: number; y: number } {
  return { x: cam.ox + worldX * cam.scale, y: cam.oy + worldY * cam.scale };
}

/** 局部点（围绕 measure 盒中心）→ 世界坐标（应用实例基础变换）。 */
function localToWorld(lx: number, ly: number, object: PaintCodeObjectState): { x: number; y: number } {
  const rad = object.rot * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: object.x + (lx * cos - ly * sin) * object.scale,
    y: object.y + (lx * sin + ly * cos) * object.scale,
  };
}

/** 选中且未进入鼠标事件调试时画的手柄：四角缩放方块 + 上方旋转圆点与连线。 */
function drawBboxHandles(
  ctx: CanvasRenderingContext2D,
  pts: readonly { readonly x: number; readonly y: number }[],
  rot: { readonly x: number; readonly y: number },
): void {
  const nw = pts[0];
  const ne = pts[1];
  if (nw === undefined || ne === undefined) return;
  const half = BBOX_HANDLES.cornerHalf;
  ctx.save();
  ctx.strokeStyle = 'rgba(110,174,238,.95)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo((nw.x + ne.x) / 2, (nw.y + ne.y) / 2);
  ctx.lineTo(rot.x, rot.y);
  ctx.stroke();
  ctx.fillStyle = '#e8f2ff';
  for (const p of pts) {
    ctx.beginPath();
    ctx.rect(p.x - half, p.y - half, half * 2, half * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(rot.x, rot.y, half, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** 画框与 bbox（屏幕坐标多边形）；选中实线 + 手柄，事件调试时转金色并隐藏手柄。 */
function drawGuides(
  ctx: CanvasRenderingContext2D,
  cam: Fit,
  box: Box,
  object: PaintCodeObjectState,
  width: number,
  height: number,
  selected: boolean,
  eventActive: boolean,
): void {
  const frame = toScreen(0, 0, cam);
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(frame.x, frame.y, CODE_FRAME_W * cam.scale, CODE_FRAME_H * cam.scale);
  ctx.fillStyle = 'rgba(139,150,165,.7)';
  ctx.font = '10px "Microsoft YaHei","PingFang SC",sans-serif';
  ctx.fillText(`${CODE_FRAME_W} × ${CODE_FRAME_H}`, frame.x + 6, frame.y + 14);

  const hw = box.w / 2;
  const hh = box.h / 2;
  const local: readonly (readonly [number, number])[] = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
  const pts = local.map(([lx, ly]) => {
    const p = localToWorld(lx, ly, object);
    return toScreen(p.x, p.y, cam);
  });
  ctx.beginPath();
  pts.forEach((p, i) => {
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.closePath();
  ctx.strokeStyle = selected ? (eventActive ? 'rgba(245,196,81,.95)' : 'rgba(110,174,238,.95)') : 'rgba(110,174,238,.85)';
  ctx.lineWidth = selected ? 1.6 : 1.2;
  if (!selected) ctx.setLineDash([5, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
  if (selected && !eventActive) drawBboxHandles(ctx, pts, rotateHandlePoint(box, object, cam));
  const suffix = eventActive ? ' · 鼠标事件' : '';
  const label = `bbox ${Math.round(box.w)} × ${Math.round(box.h)}${suffix}`;
  ctx.font = '10px "Microsoft YaHei","PingFang SC",sans-serif';
  const tw = ctx.measureText(label).width;
  const lx = Math.min(Math.max(4, pts[0]?.x ?? 0), width - tw - 12);
  const ly = Math.min(Math.max(12, (pts[0]?.y ?? 0) - 6), height - 6);
  ctx.fillStyle = 'rgba(14,19,27,.8)';
  ctx.fillRect(lx - 4, ly - 10, tw + 8, 14);
  ctx.fillStyle = 'rgba(160,204,250,.95)';
  ctx.fillText(label, lx, ly);
  ctx.restore();
}

export function paintCodeFrame(
  canvas: HTMLCanvasElement,
  size: { readonly w: number; readonly h: number },
  proto: CodeProto,
  material: Material | null,
  props: Readonly<Record<string, number>>,
  state: ActionParams,
  object: PaintCodeObjectState,
  view: Fit | null,
  show: { readonly grid?: boolean; readonly axes?: boolean } = {},
  selection: { readonly selected: boolean; readonly eventActive: boolean } = { selected: false, eventActive: false },
): PaintCodeFrameInfo {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(size.w * dpr));
  canvas.height = Math.max(1, Math.round(size.h * dpr));
  const ctx = canvas.getContext('2d');
  const box = measureBox(proto, material, props, state);
  const cam = view ?? codeFrameFit(size);
  if (ctx === null) return { box, cam, object };
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawBackdrop(ctx, size.w, size.h, cam, show);
  if (material !== null) {
    const center = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const rad = object.rot * DEG;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const origin = {
      x: object.x - (center.x * object.scale * cos - center.y * object.scale * sin),
      y: object.y - (center.x * object.scale * sin + center.y * object.scale * cos),
    };
    const screen = toScreen(origin.x, origin.y, cam);
    const view_: InstanceView = {
      ...baseView(proto, props, state),
      box,
      localBox: box,
      scale: object.scale * cam.scale,
      rot: object.rot,
      at: world(screen.x, screen.y),
    };
    try {
      material.draw(contextRaster(ctx, dpr), view_);
    } catch {
      // 素材 draw 抛错时保留底图，错误正文由右坞就近报。
    }
  }
  drawGuides(ctx, cam, box, object, size.w, size.h, selection.selected, selection.eventActive);
  return { box, cam, object };
}

/** 画布 CSS 像素 → 素材局部坐标（围绕 measure 盒中心），供 bindings 命中与判断是否落在 bbox 内。 */
export function codeLocalOf(clientX: number, clientY: number, rect: DOMRect, frame: PaintCodeFrameInfo): PaintCodeLocalPoint {
  const wx = (clientX - rect.left - frame.cam.ox) / frame.cam.scale;
  const wy = (clientY - rect.top - frame.cam.oy) / frame.cam.scale;
  const dx = wx - frame.object.x;
  const dy = wy - frame.object.y;
  const rad = frame.object.rot * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const scale = Math.max(0.0001, frame.object.scale);
  const x = (dx * cos + dy * sin) / scale;
  const y = (-dx * sin + dy * cos) / scale;
  return {
    x, y, w: frame.box.w, h: frame.box.h,
    inside: Math.abs(x) <= frame.box.w / 2 && Math.abs(y) <= frame.box.h / 2,
  };
}
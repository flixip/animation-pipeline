// 程序化实例 bbox 的屏幕几何：四角 / 旋转手柄 / 命中判断，以及对象态拖拽的纯变换数学。
import type { Box } from '../../../contract/types.ts';
import type { Fit } from '../canvas/paint-geom.ts';
import { CODE_OBJECT_FIELDS, clampObjectField } from './paint-code-object.ts';
import type { PaintCodeObjectState } from './paint-code-object.ts';

export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

export type BboxHandle = 'nw' | 'ne' | 'se' | 'sw' | 'rotate' | 'body' | 'outside';

/** cornerHalf：四角方形手柄半边长；rotateOffset：旋转圆点离上边中点的屏幕距离；hit*：命中半径。 */
export const BBOX_HANDLES = { cornerHalf: 5, rotateOffset: 26, hitRadius: 9, rotateHitRadius: 10 } as const;

const DEG = Math.PI / 180;
const CORNERS = ['nw', 'ne', 'se', 'sw'] as const;

function localToWorld(lx: number, ly: number, object: PaintCodeObjectState): ScreenPoint {
  const rad = object.rot * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: object.x + (lx * cos - ly * sin) * object.scale,
    y: object.y + (lx * sin + ly * cos) * object.scale,
  };
}

function toScreen(worldPoint: ScreenPoint, cam: Fit): ScreenPoint {
  return { x: cam.ox + worldPoint.x * cam.scale, y: cam.oy + worldPoint.y * cam.scale };
}

/** 四角屏幕坐标，顺序 nw → ne → se → sw（随 rot / scale 旋转缩放）。 */
export function bboxScreenPoints(box: Box, object: PaintCodeObjectState, cam: Fit): readonly ScreenPoint[] {
  const hw = box.w / 2;
  const hh = box.h / 2;
  const corners: readonly (readonly [number, number])[] = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
  return corners.map(([lx, ly]) => toScreen(localToWorld(lx, ly, object), cam));
}

/** 旋转手柄：上边中点沿 bbox 本地「上」方向外推固定屏幕像素。 */
export function rotateHandlePoint(box: Box, object: PaintCodeObjectState, cam: Fit): ScreenPoint {
  const pts = bboxScreenPoints(box, object, cam);
  const nw = pts[0] ?? { x: 0, y: 0 };
  const ne = pts[1] ?? { x: 0, y: 0 };
  const rad = object.rot * DEG;
  return {
    x: (nw.x + ne.x) / 2 + Math.sin(rad) * BBOX_HANDLES.rotateOffset,
    y: (nw.y + ne.y) / 2 - Math.cos(rad) * BBOX_HANDLES.rotateOffset,
  };
}

function hitCorner(screen: ScreenPoint, pts: readonly ScreenPoint[]): BboxHandle | null {
  for (let i = 0; i < pts.length; i += 1) {
    const p = pts[i];
    if (p === undefined) continue;
    if (Math.hypot(screen.x - p.x, screen.y - p.y) <= BBOX_HANDLES.hitRadius) return CORNERS[i] ?? null;
  }
  return null;
}

/**
 * 屏幕点命中：选中状态下先量旋转圆点与四角手柄，再按逆变换判断是否落在 bbox 内；
 * 未选中只区分 body / outside，避免误拖看不见的手柄。
 */
export function hitBbox(
  screen: ScreenPoint,
  box: Box,
  object: PaintCodeObjectState,
  cam: Fit,
  selected: boolean,
): BboxHandle {
  const pts = bboxScreenPoints(box, object, cam);
  if (selected) {
    if (box.w > 0 && box.h > 0) {
      const rot = rotateHandlePoint(box, object, cam);
      if (Math.hypot(screen.x - rot.x, screen.y - rot.y) <= BBOX_HANDLES.rotateHitRadius) return 'rotate';
      const corner = hitCorner(screen, pts);
      if (corner !== null) return corner;
    }
  }
  const wx = (screen.x - cam.ox) / cam.scale;
  const wy = (screen.y - cam.oy) / cam.scale;
  const rad = object.rot * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = wx - object.x;
  const dy = wy - object.y;
  const scale = Math.max(0.0001, object.scale);
  const lx = (dx * cos + dy * sin) / scale;
  const ly = (-dx * sin + dy * cos) / scale;
  return Math.abs(lx) <= box.w / 2 && Math.abs(ly) <= box.h / 2 ? 'body' : 'outside';
}

function clampObject(next: PaintCodeObjectState): PaintCodeObjectState {
  const out = { ...next };
  for (const field of CODE_OBJECT_FIELDS) out[field.id] = clampObjectField(field, next[field.id]);
  return out;
}

function normalizeDegrees(delta: number): number {
  return ((delta + 540) % 360) - 180;
}

/**
 * 拖拽变换：move 平移中心；scale 以中心为锚点等比缩放（x/y 不变）；rotate 绕中心旋转，按住 Shift 吸附 15°。
 */
export function dragObjectTransform(
  mode: 'move' | 'scale' | 'rotate',
  start: PaintCodeObjectState,
  startWorld: ScreenPoint,
  currentWorld: ScreenPoint,
  shift: boolean,
): PaintCodeObjectState {
  if (mode === 'move') {
    return clampObject({ ...start, x: start.x + currentWorld.x - startWorld.x, y: start.y + currentWorld.y - startWorld.y });
  }
  if (mode === 'scale') {
    const d0 = Math.hypot(startWorld.x - start.x, startWorld.y - start.y);
    const d1 = Math.hypot(currentWorld.x - start.x, currentWorld.y - start.y);
    if (d0 < 1e-6) return start;
    return clampObject({ ...start, scale: start.scale * (d1 / d0) });
  }
  const a0 = Math.atan2(startWorld.y - start.y, startWorld.x - start.x);
  const a1 = Math.atan2(currentWorld.y - start.y, currentWorld.x - start.x);
  let rot = start.rot + normalizeDegrees((a1 - a0) / DEG);
  if (shift) rot = Math.round(rot / 15) * 15;
  return clampObject({ ...start, rot });
}
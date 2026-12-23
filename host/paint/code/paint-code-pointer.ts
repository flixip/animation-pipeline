// 绘画区程序化实例的指针状态机（纯逻辑，不依赖 React 状态）：
// 对象态：点选实例、bbox 拖移/四角缩放/旋转、点 bbox 外取消；鼠标事件态：按已勾选事件转发素材。
import type { PointerEvent as ReactPointerEvent } from 'react';
import { codeLocalOf } from './paint-code-frame.ts';
import type { PaintCodeFrameInfo } from './paint-code-frame.ts';
import { dragObjectTransform, hitBbox } from './paint-code-bbox.ts';
import type { BboxHandle, ScreenPoint } from './paint-code-bbox.ts';
import type { PaintCodeObjectState } from './paint-code-object.ts';
import type { PaintCodeState } from './usePaintCode.ts';

export interface PointerEnv {
  readonly code: PaintCodeState | null;
  readonly active: boolean;
  readonly canvas: HTMLCanvasElement | null;
  readonly frame: PaintCodeFrameInfo | null;
  readonly setDragging: (value: boolean) => void;
  readonly setCursor: (value: string) => void;
}

type ObjectMode = 'move' | 'scale' | 'rotate';

interface ObjectGesture {
  readonly kind: 'object';
  readonly pointerId: number;
  readonly mode: ObjectMode;
  readonly startWorld: ScreenPoint;
  readonly startObject: PaintCodeObjectState;
  latest: PaintCodeObjectState;
  changed: boolean;
}

interface MaterialGesture {
  readonly kind: 'material';
  readonly pointerId: number;
  lastX: number;
  lastY: number;
  readonly startX: number;
  readonly startY: number;
  moved: boolean;
}

type Gesture = ObjectGesture | MaterialGesture;

export interface PointerRuntime {
  gesture: Gesture | null;
}

export function createPointerRuntime(): PointerRuntime {
  return { gesture: null };
}

const hasMode = (modes: PaintCodeState['eventModes']): boolean => modes.click || modes.drag || modes.wheel;

const sameObject = (a: PaintCodeObjectState, b: PaintCodeObjectState): boolean =>
  a.x === b.x && a.y === b.y && a.rot === b.rot && a.scale === b.scale;

function pointerPoint(env: PointerEnv, event: ReactPointerEvent<HTMLCanvasElement>): { screen: ScreenPoint; world: ScreenPoint } | null {
  const frame = env.frame;
  const canvas = env.canvas;
  if (frame === null || canvas === null) return null;
  const rect = canvas.getBoundingClientRect();
  const screen = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  return {
    screen,
    world: { x: (screen.x - frame.cam.ox) / frame.cam.scale, y: (screen.y - frame.cam.oy) / frame.cam.scale },
  };
}

function modeOfHit(hit: BboxHandle): ObjectMode {
  if (hit === 'rotate') return 'rotate';
  return hit === 'nw' || hit === 'ne' || hit === 'se' || hit === 'sw' ? 'scale' : 'move';
}

function beginObjectGesture(
  rt: PointerRuntime,
  event: ReactPointerEvent<HTMLCanvasElement>,
  frame: PaintCodeFrameInfo,
  world: ScreenPoint,
  mode: ObjectMode,
): void {
  event.currentTarget.setPointerCapture(event.pointerId);
  rt.gesture = {
    kind: 'object', pointerId: event.pointerId, mode, startWorld: world,
    startObject: frame.object, latest: frame.object, changed: false,
  };
}

function pointerDown(rt: PointerRuntime, env: PointerEnv, event: ReactPointerEvent<HTMLCanvasElement>): void {
  const code = env.code;
  const frame = env.frame;
  if (event.button !== 0 || !env.active || code === null || frame === null) return;
  const pos = pointerPoint(env, event);
  if (pos === null) return;
  const hit = hitBbox(pos.screen, frame.box, frame.object, frame.cam, code.selected);
  const interacting = code.selected && hasMode(code.eventModes);
  if (interacting) {
    if (hit === 'outside') {
      code.clearSelection();
      env.setCursor('default');
      return;
    }
    if (!code.eventModes.click && !code.eventModes.drag) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    rt.gesture = {
      kind: 'material', pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY,
      startX: event.clientX, startY: event.clientY, moved: false,
    };
    env.setDragging(code.eventModes.drag && code.hasDrag);
    return;
  }
  if (hit === 'outside') {
    if (code.selected) code.clearSelection();
    env.setCursor('default');
    return;
  }
  if (!code.selected) code.selectInstance();
  beginObjectGesture(rt, event, frame, pos.world, code.selected ? modeOfHit(hit) : 'move');
}

function moveObject(env: PointerEnv, event: ReactPointerEvent<HTMLCanvasElement>, g: ObjectGesture): void {
  const pos = pointerPoint(env, event);
  const code = env.code;
  if (pos === null || code === null) return;
  const next = dragObjectTransform(g.mode, g.startObject, g.startWorld, pos.world, event.shiftKey);
  if (!g.changed && !sameObject(next, g.startObject)) g.changed = true;
  g.latest = next;
  code.previewObject(next);
}

function moveMaterial(env: PointerEnv, event: ReactPointerEvent<HTMLCanvasElement>, g: MaterialGesture): void {
  const dx = event.clientX - g.lastX;
  const dy = event.clientY - g.lastY;
  g.lastX = event.clientX;
  g.lastY = event.clientY;
  if (!g.moved && Math.hypot(event.clientX - g.startX, event.clientY - g.startY) >= 3) g.moved = true;
  const code = env.code;
  if (!g.moved || code === null || !code.eventModes.drag || !code.hasDrag) return;
  const frame = env.frame;
  const canvas = env.canvas;
  if (frame === null || canvas === null) return;
  env.setDragging(true);
  code.dragBy({ ...codeLocalOf(event.clientX, event.clientY, canvas.getBoundingClientRect(), frame), dx, dy });
}

function hoverCursor(env: PointerEnv, event: ReactPointerEvent<HTMLCanvasElement>): string {
  const code = env.code;
  const frame = env.frame;
  if (!env.active || code === null || frame === null) return 'default';
  const pos = pointerPoint(env, event);
  if (pos === null) return 'default';
  const hit = hitBbox(pos.screen, frame.box, frame.object, frame.cam, code.selected);
  const interacting = code.selected && hasMode(code.eventModes);
  if (interacting) {
    if (hit === 'outside') return 'default';
    if (code.eventModes.drag && code.hasDrag) return 'grab';
    return code.eventModes.click && code.hasClickAction ? 'pointer' : 'default';
  }
  if (hit === 'outside') return 'default';
  if (!code.selected) return 'pointer';
  if (hit === 'rotate') return 'crosshair';
  if (hit === 'nw' || hit === 'se') return 'nwse-resize';
  if (hit === 'ne' || hit === 'sw') return 'nesw-resize';
  return 'move';
}

function pointerMove(rt: PointerRuntime, env: PointerEnv, event: ReactPointerEvent<HTMLCanvasElement>): void {
  const g = rt.gesture;
  if (g === null) {
    env.setCursor(hoverCursor(env, event));
    return;
  }
  if (g.pointerId !== event.pointerId) return;
  if (g.kind === 'object') moveObject(env, event, g);
  else moveMaterial(env, event, g);
}

function pointerUp(
  rt: PointerRuntime,
  env: PointerEnv,
  event: ReactPointerEvent<HTMLCanvasElement>,
  cancelled: boolean,
): void {
  const g = rt.gesture;
  if (g === null || g.pointerId !== event.pointerId) return;
  rt.gesture = null;
  env.setDragging(false);
  if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  const code = env.code;
  if (code === null) return;
  if (g.kind === 'object') {
    if (cancelled) code.previewObject(g.startObject);
    else if (g.changed) void code.commitObject(g.latest);
    return;
  }
  const frame = env.frame;
  const canvas = env.canvas;
  if (cancelled || g.moved || !code.eventModes.click || !code.hasClickAction || frame === null || canvas === null) return;
  code.clickAt(codeLocalOf(event.clientX, event.clientY, canvas.getBoundingClientRect(), frame));
}

function pointerLeave(rt: PointerRuntime, env: PointerEnv): void {
  if (rt.gesture === null) env.setCursor('default');
}

export { pointerDown, pointerMove, pointerUp, pointerLeave };
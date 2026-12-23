// 绘画区程序化实例画布的指针分派：把拖拽 / 点击换算成素材局部坐标，交给 Material.bindings 事件时计算。
// 画布平移 / 缩放由 CanvasViewport 管；滚轮在 bbox 内由 PaintCodeStage 先交给素材 wheel 绑定。
import { useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { DragEventInput } from '../../../contract/types.ts';
import { codeLocalOf } from './paint-code-frame.ts';
import type { PaintCodeFrameInfo } from './paint-code-frame.ts';
import type { PaintCodeState } from './usePaintCode.ts';

interface DragState {
  readonly pointerId: number;
  lastX: number;
  lastY: number;
  readonly startX: number;
  readonly startY: number;
  moved: boolean;
}

interface Latest {
  readonly code: PaintCodeState | null;
  readonly active: boolean;
  readonly frameRef: RefObject<PaintCodeFrameInfo | null>;
}

export function usePaintCodePointer(
  code: PaintCodeState | null,
  active: boolean,
  canvasRef: RefObject<HTMLCanvasElement | null>,
  frameRef: RefObject<PaintCodeFrameInfo | null>,
) {
  const dragRef = useRef<DragState | null>(null);
  const [dragging, setDragging] = useState(false);
  const latest = useRef<Latest>({ code, active, frameRef });
  latest.current = { code, active, frameRef };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (event.button !== 0 || !active) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      lastX: event.clientX,
      lastY: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
    if (code?.hasDrag === true) setDragging(true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.lastX;
    const dy = event.clientY - drag.lastY;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= 3) {
      drag.moved = true;
    }
    const frame = latest.current.frameRef.current;
    const codeNow = latest.current.code;
    if (!drag.moved || codeNow?.hasDrag !== true || frame === null) return;
    const point = codeLocalOf(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect(), frame);
    const input: DragEventInput = { ...point, dx, dy };
    codeNow.dragBy(input);
  };

  const finish = (event: ReactPointerEvent<HTMLCanvasElement>, cancelled: boolean): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    const frame = latest.current.frameRef.current;
    const codeNow = latest.current.code;
    if (cancelled || drag.moved || codeNow?.hasClickAction !== true || frame === null) return;
    const point = codeLocalOf(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect(), frame);
    codeNow.clickAt(point);
  };

  return {
    dragging,
    onPointerDown,
    onPointerMove,
    onPointerUp: (event: ReactPointerEvent<HTMLCanvasElement>) => finish(event, false),
    onPointerCancel: (event: ReactPointerEvent<HTMLCanvasElement>) => finish(event, true),
  };
}
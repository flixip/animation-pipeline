// 绘画区程序化实例画布的指针分派：把拖拽 / 滚轮 / 点击换算成素材局部坐标，交给 Material.bindings 事件时计算。
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { DragEventInput, PointerSpace } from '../../../contract/types.ts';
import type { PaintCodeFit } from './paint-code-frame.ts';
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
  readonly fit: PaintCodeFit | null;
}

const cssLocal = (clientX: number, clientY: number, rect: DOMRect, fit: PaintCodeFit): PointerSpace => ({
  x: (clientX - rect.left - fit.originX) / fit.scale,
  y: (clientY - rect.top - fit.originY) / fit.scale,
  w: fit.box.w,
  h: fit.box.h,
});

export function usePaintCodePointer(
  code: PaintCodeState | null,
  active: boolean,
  fit: PaintCodeFit | null,
  canvasRef: RefObject<HTMLCanvasElement | null>,
) {
  const dragRef = useRef<DragState | null>(null);
  const [dragging, setDragging] = useState(false);
  const latest = useRef<Latest>({ code, active, fit });
  latest.current = { code, active, fit };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const onWheel = (event: WheelEvent): void => {
      const cur = latest.current;
      if (!cur.active || cur.code === null || cur.fit === null || !cur.code.hasWheel) return;
      event.preventDefault();
      const point = cssLocal(event.clientX, event.clientY, canvas.getBoundingClientRect(), cur.fit);
      cur.code.wheelBy({ ...point, deltaX: event.deltaX, deltaY: event.deltaY });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [canvasRef]);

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
    if (!drag.moved || code?.hasDrag !== true || fit === null) return;
    const point = cssLocal(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect(), fit);
    const input: DragEventInput = { ...point, dx, dy };
    code.dragBy(input);
  };

  const finish = (event: ReactPointerEvent<HTMLCanvasElement>, cancelled: boolean): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (cancelled || drag.moved || code?.hasClickAction !== true || fit === null) return;
    const point = cssLocal(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect(), fit);
    code.clickAt(point);
  };

  return {
    dragging,
    onPointerDown,
    onPointerMove,
    onPointerUp: (event: ReactPointerEvent<HTMLCanvasElement>) => finish(event, false),
    onPointerCancel: (event: ReactPointerEvent<HTMLCanvasElement>) => finish(event, true),
  };
}
// 绘画区程序化实例画布的指针分派：按 Material.bindings 把拖动写成属性、把点击写成动作触发。
import { useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { PaintCodeState } from './usePaintCode.ts';

interface DragState {
  readonly pointerId: number;
  lastX: number;
  lastY: number;
  readonly startX: number;
  readonly startY: number;
  moved: boolean;
}

export function usePaintCodePointer(code: PaintCodeState | null, active: boolean) {
  const dragRef = useRef<DragState | null>(null);
  const [dragging, setDragging] = useState(false);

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
    if (drag.moved && code?.hasDrag === true) code.dragBy(dx, dy);
  };

  const finish = (event: ReactPointerEvent<HTMLCanvasElement>, cancelled: boolean): void => {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (!cancelled && !drag.moved && code?.hasClickAction === true) code.triggerClick();
  };

  return {
    dragging,
    onPointerDown,
    onPointerMove,
    onPointerUp: (event: ReactPointerEvent<HTMLCanvasElement>) => finish(event, false),
    onPointerCancel: (event: ReactPointerEvent<HTMLCanvasElement>) => finish(event, true),
  };
}
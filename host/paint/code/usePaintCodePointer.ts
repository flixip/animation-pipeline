// 绘画区程序化实例画布的指针入口：React 事件 + 游标状态，具体状态机在 paint-code-pointer.ts。
import { useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type { PaintCodeFrameInfo } from './paint-code-frame.ts';
import { createPointerRuntime, pointerDown, pointerLeave, pointerMove, pointerUp } from './paint-code-pointer.ts';
import type { PointerEnv } from './paint-code-pointer.ts';
import type { PaintCodeState } from './usePaintCode.ts';

export function usePaintCodePointer(
  code: PaintCodeState | null,
  active: boolean,
  canvasRef: RefObject<HTMLCanvasElement | null>,
  frameRef: RefObject<PaintCodeFrameInfo | null>,
) {
  const runtime = useRef(createPointerRuntime());
  const [dragging, setDragging] = useState(false);
  const [cursor, setCursor] = useState('default');
  const env = (): PointerEnv => ({
    code, active, canvas: canvasRef.current, frame: frameRef.current, setDragging, setCursor,
  });
  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>): void => pointerDown(runtime.current, env(), event);
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>): void => pointerMove(runtime.current, env(), event);
  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>): void => pointerUp(runtime.current, env(), event, false);
  const onPointerCancel = (event: ReactPointerEvent<HTMLCanvasElement>): void => pointerUp(runtime.current, env(), event, true);
  const onLeave = (): void => pointerLeave(runtime.current, env());

  return { dragging, cursor, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLeave };
}
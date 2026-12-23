// 绘画区的程序化实例画布：沿用几何实例的视口（网格 / 坐标轴 / 平移缩放 / bbox），
// 叠加实例基础变换与 1920×1080 画框；对象态选中/bbox 变换与鼠标事件态由 usePaintCodePointer 分派。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import { CanvasViewport } from '../canvas/CanvasViewport.tsx';
import { useSpacePan } from '../hooks/useSpacePan.ts';
import { codeLocalOf, codeFrameFit, paintCodeFrame } from './paint-code-frame.ts';
import type { PaintCodeFrameInfo } from './paint-code-frame.ts';
import { DEFAULT_CODE_OBJECT } from './paint-code-object.ts';
import { usePaintCodePointer } from './usePaintCodePointer.ts';
import type { PaintCodeState } from './usePaintCode.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;

export interface PaintCodeStageProps {
  readonly proto: CodeProto;
  readonly code: PaintCodeState | null;
  readonly fitKey?: number;
  readonly showGrid?: boolean;
  readonly showAxes?: boolean;
}

function StageStatus({ text }: { readonly text: string | null }) {
  if (text === null) return null;
  return (
    <p className="note" style={{ position: 'absolute', left: 16, top: 16, maxWidth: 520 }} data-testid="paint-code-status">
      {text}
    </p>
  );
}

function useStageSize(canvasRef: RefObject<HTMLCanvasElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = canvasRef.current;
    if (el === null) return;
    const sync = (): void => {
      const rect = el.getBoundingClientRect();
      const next = { w: Math.round(rect.width), h: Math.round(rect.height) };
      setSize((prev) => (prev.w === next.w && prev.h === next.h ? prev : next));
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, [canvasRef]);
  return size;
}

/** 只有「已选中实例 + 勾了滚轮 + 指针在 bbox 内」才把滚轮交给素材，否则走画布缩放。 */
function wheelCapture(
  code: PaintCodeState | null,
  event: WheelEvent,
  canvas: HTMLCanvasElement | null,
  frame: PaintCodeFrameInfo | null,
): boolean {
  if (code === null || !code.selected || !code.eventModes.wheel || !code.hasWheel || frame === null || canvas === null) return false;
  const point = codeLocalOf(event.clientX, event.clientY, canvas.getBoundingClientRect(), frame);
  if (!point.inside) return false;
  event.preventDefault();
  code.wheelBy({ ...point, deltaX: event.deltaX, deltaY: event.deltaY });
  return true;
}

export function PaintCodeStage({ proto, code, fitKey = 0, showGrid = true, showAxes = true }: PaintCodeStageProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef<ReturnType<typeof codeFrameFit> | null>(null);
  const fitRef = useRef<ReturnType<typeof codeFrameFit> | null>(null);
  const frameRef = useRef<PaintCodeFrameInfo | null>(null);
  const size = useStageSize(canvasRef);
  const [version, setVersion] = useState(0);
  const repaint = useCallback(() => setVersion((v) => v + 1), []);
  const { spaceRef, space } = useSpacePan();

  useEffect(() => {
    viewRef.current = null;
    fitRef.current = null;
    repaint();
  }, [fitKey, repaint]);

  const material = code?.material ?? null;
  const props = code?.props ?? {};
  const state = code?.state ?? {};
  const object = code?.object ?? DEFAULT_CODE_OBJECT;
  const modes = code?.eventModes ?? { click: false, drag: false, wheel: false };
  const selected = code?.selected === true;
  const eventActive = selected && (modes.click || modes.drag || modes.wheel);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || size.w < 2 || size.h < 2) return;
    fitRef.current = codeFrameFit(size);
    frameRef.current = paintCodeFrame(canvas, size, proto, material, props, state, object, viewRef.current, {
      grid: showGrid, axes: showAxes,
    }, { selected, eventActive });
  }, [version, size, proto, material, props, state, object, showGrid, showAxes, selected, eventActive]);

  const onWheelCapture = useCallback((event: WheelEvent): boolean =>
    wheelCapture(code, event, canvasRef.current, frameRef.current), [code]);
  const pointer = usePaintCodePointer(code, material !== null, canvasRef, frameRef);
  const status = code?.loadError ?? (material === null ? `正在加载 ${proto.file} …` : null);
  const cursor = space ? 'grab' : pointer.dragging ? 'grabbing' : pointer.cursor;

  return (
    <main className="stage" data-testid="paint-stage" data-code-kind={proto.kind}>
      <CanvasViewport
        testId="paint-code-canvas"
        canvasRef={canvasRef}
        viewRef={viewRef}
        fitRef={fitRef}
        repaint={repaint}
        spaceRef={spaceRef}
        cursor={cursor}
        resetOnDoubleClick={!eventActive}
        onDown={pointer.onPointerDown}
        onMove={pointer.onPointerMove}
        onUp={pointer.onPointerUp}
        onCancel={pointer.onPointerCancel}
        onLeave={pointer.onLeave}
        onWheelCapture={onWheelCapture}
      />
      <StageStatus text={status} />
    </main>
  );
}
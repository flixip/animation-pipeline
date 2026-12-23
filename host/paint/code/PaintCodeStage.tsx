// 绘画区的程序化实例画布：按 Material 契约画当前 props 一帧，
// 指针事件交给 usePaintCodePointer 按 bindings 分派（试点只用 measure 盒做命中）。
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import { paintCodeFit, paintCodeFrame } from './paint-code-frame.ts';
import { usePaintCodePointer } from './usePaintCodePointer.ts';
import type { PaintCodeState } from './usePaintCode.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;

export function PaintCodeStage({ proto, code }: { readonly proto: CodeProto; readonly code: PaintCodeState | null }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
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
  }, []);

  const material = code?.material ?? null;
  const props = code?.props ?? {};
  const state = code?.state ?? {};
  const fit = useMemo(
    () => (material === null ? null : paintCodeFit(size, proto, material, props)),
    [size, proto, material, props],
  );
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || material === null || size.w < 2 || size.h < 2) return;
    paintCodeFrame(canvas, size, proto, material, props, state);
  }, [material, proto, props, state, size]);

  const active = material !== null && (code?.hasDrag === true || code?.hasWheel === true || code?.hasClickAction === true);
  const pointer = usePaintCodePointer(code, active, fit, canvasRef);
  const status = code?.loadError ?? (material === null ? `正在加载 ${proto.file} …` : null);

  return (
    <main className="stage" data-testid="paint-stage" data-code-kind={proto.kind}>
      <canvas
        ref={canvasRef}
        data-testid="paint-code-canvas"
        style={{
          display: 'block',
          width: '100%',
          height: '100%',
          cursor: pointer.dragging ? 'grabbing' : active ? (code?.hasDrag === true ? 'grab' : 'pointer') : 'default',
          touchAction: 'none',
        }}
        onPointerDown={pointer.onPointerDown}
        onPointerMove={pointer.onPointerMove}
        onPointerUp={pointer.onPointerUp}
        onPointerCancel={pointer.onPointerCancel}
      />
      {status === null ? null : (
        <p className="note" style={{ position: 'absolute', left: 16, top: 16, maxWidth: 520 }} data-testid="paint-code-status">
          {status}
        </p>
      )}
    </main>
  );
}
// 素材台面 / 剪辑区共用的画布交互壳：
// 画布元素本身 + 滚轮缩放（锚在指针）、双击回适配、中键 / 空格拖动平移；
// 有对象交互的场景（素材台面）再把 pointer down/move/up 接出去给指针系统。
import { useRef } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { panBy } from '../../viewport.ts';
import type { Viewport } from '../../viewport.ts';
import type { Fit } from './paint-geom.ts';
import { useCanvasZoom } from './paint-canvas-zoom.ts';

export interface CanvasViewportProps {
  readonly testId: string;
  readonly ariaLabel?: string;
  readonly cursor?: string;
  readonly canvasRef: { current: HTMLCanvasElement | null };
  readonly viewRef: { current: Viewport | null };
  readonly fitRef: { current: Fit | null };
  readonly repaint: () => void;
  /** 空格键按住状态；传了就支持「空格 + 左键」平移。 */
  readonly spaceRef?: { readonly current: boolean };
  /** 左键空白处也直接拖平移（剪辑区空白画布用；素材台面左键要留给框选 / 编辑）。 */
  readonly leftPan?: boolean;
  /** 双击画布是否回到适配视图；素材台面编辑态要关掉，避免和双击边插点冲突。 */
  readonly resetOnDoubleClick?: boolean;
  readonly onDown?: (event: ReactPointerEvent<HTMLCanvasElement>) => void;
  /** 在左键 / 中键平移之前先问一句：返回 true = 这一次按下被对象交互吃掉（不启动平移）。 */
  readonly onBeforePan?: (event: ReactPointerEvent<HTMLCanvasElement>) => boolean;
  readonly onMove?: (event: ReactPointerEvent<HTMLCanvasElement>) => void;
  readonly onUp?: (event: ReactPointerEvent<HTMLCanvasElement>) => void;
  readonly onCancel?: (event: ReactPointerEvent<HTMLCanvasElement>) => void;
  readonly onLeave?: (event: ReactPointerEvent<HTMLCanvasElement>) => void;
  readonly onDoubleClick?: (event: ReactMouseEvent<HTMLCanvasElement>) => void;
  readonly onContextMenu?: (event: ReactMouseEvent<HTMLCanvasElement>) => void;
  /** 滚轮先过这里：返回 true 表示已消费（如素材滚轮绑定命中 bbox），不再缩放画布。 */
  readonly onWheelCapture?: (event: WheelEvent) => boolean;
}

interface PanDrag {
  readonly x: number;
  readonly y: number;
  readonly pointerId: number;
}

export function CanvasViewport(props: CanvasViewportProps) {
  const { testId, ariaLabel, cursor = 'default', canvasRef, viewRef, fitRef, repaint,
    spaceRef, leftPan = false, resetOnDoubleClick = true } = props;
  const panRef = useRef<PanDrag | null>(null);
  useCanvasZoom(canvasRef, fitRef, viewRef, resetOnDoubleClick === false, repaint, props.onWheelCapture);

  const down = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (props.onBeforePan?.(event) === true) return;
    const wantsPan = event.button === 1 || (event.button === 0 && (leftPan || spaceRef?.current === true));
    if (!wantsPan) {
      props.onDown?.(event);
      return;
    }
    // 首次拖平移就把「适配」冻住：否则松手 / 重绘时视图会重新 fit 回去。
    if (viewRef.current === null && fitRef.current !== null) viewRef.current = fitRef.current;
    panRef.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const move = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const pan = panRef.current;
    if (pan === null) {
      props.onMove?.(event);
      return;
    }
    const fit = fitRef.current;
    if (fit === null) return;
    const dx = event.clientX - pan.x;
    const dy = event.clientY - pan.y;
    viewRef.current = panBy(viewRef.current ?? fit, dx, dy);
    panRef.current = { x: event.clientX, y: event.clientY, pointerId: pan.pointerId };
    repaint();
  };

  const endPan = (event: ReactPointerEvent<HTMLCanvasElement>): boolean => {
    if (panRef.current === null) return false;
    panRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    return true;
  };

  const up = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (endPan(event)) return;
    props.onUp?.(event);
  };

  const cancel = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (endPan(event)) return;
    if (props.onCancel !== undefined) props.onCancel(event);
    else props.onUp?.(event);
  };

  return (
    <canvas
      ref={canvasRef}
      data-testid={testId}
      aria-label={ariaLabel}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      onPointerLeave={(event) => {
        if (panRef.current !== null) return;
        props.onLeave?.(event);
      }}
      onDoubleClick={props.onDoubleClick}
      onContextMenu={props.onContextMenu}
      style={{ width: '100%', height: '100%', display: 'block', cursor, touchAction: 'none' }}
    />
  );
}
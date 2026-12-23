// 画布的滚轮缩放 / 双击适配：挂原生监听，`passive:false` 才能拦住页面滚动。
import { useEffect, type RefObject } from 'react';
import { zoomAt } from '../../viewport.ts';
import type { Viewport } from '../../viewport.ts';
import type { Fit } from './paint-geom.ts';

export function useCanvasZoom(
  ref: RefObject<HTMLCanvasElement | null>,
  fitRef: { current: Fit | null },
  viewRef: { current: Viewport | null },
  edit: boolean,
  repaint: () => void,
  onWheelCapture?: (event: WheelEvent) => boolean,
): void {
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const wheel = (event: WheelEvent): void => {
      if (onWheelCapture?.(event) === true) return;
      const fit = fitRef.current;
      if (fit === null) return;
      event.preventDefault();
      // 锚点按 CSS px：el.width 是后备缓冲，乘它会让缩放锚点在高分屏偏掉。
      const rect = el.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      // 绘画台照 draw `interact/index.js` 的滚轮：不夹最小 / 最大层级，放大缩小都不设限。
      viewRef.current = zoomAt(viewRef.current ?? fit, event.deltaY < 0 ? 1.1 : 1 / 1.1, px, py, null);
      repaint();
    };
    const double = (): void => {
      // 编辑态的双击归"边上加点"（React 的 onDoubleClick），不把视图打回适配。
      if (edit) return;
      fitRef.current = null; // 双击 = 重新适配当前范围（内容变了也居中）
      viewRef.current = null;
      repaint();
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('dblclick', double);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('dblclick', double);
    };
  }, [edit, onWheelCapture]);
}

// 绘画区程序化实例的选中态与鼠标事件调试开关：未选中不能开启事件，取消选中自动清空。
import { useCallback, useEffect, useState } from 'react';

export type CodePointerEvent = 'click' | 'drag' | 'wheel';
export type CodeEventModes = Readonly<Record<CodePointerEvent, boolean>>;

const NONE: CodeEventModes = { click: false, drag: false, wheel: false };

const sameModes = (a: CodeEventModes, b: CodeEventModes): boolean =>
  a.click === b.click && a.drag === b.drag && a.wheel === b.wheel;

export function usePaintCodeInteraction(key: string | null, available: CodeEventModes) {
  const [selected, setSelected] = useState(false);
  const [modes, setModes] = useState<CodeEventModes>(NONE);

  useEffect(() => {
    setSelected(false);
    setModes(NONE);
  }, [key]);

  useEffect(() => {
    setModes((prev) => {
      const next: CodeEventModes = {
        click: prev.click && available.click,
        drag: prev.drag && available.drag,
        wheel: prev.wheel && available.wheel,
      };
      return sameModes(prev, next) ? prev : next;
    });
  }, [available.click, available.drag, available.wheel]);

  const select = useCallback((): void => setSelected(true), []);
  const clear = useCallback((): void => {
    setSelected(false);
    setModes(NONE);
  }, []);
  const toggle = useCallback((event: CodePointerEvent): void => {
    if (!selected || !available[event]) return;
    setModes((prev) => ({ ...prev, [event]: !prev[event] }));
  }, [selected, available]);

  return { selected, modes, select, clear, toggle };
}
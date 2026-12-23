import { useLayoutEffect, useMemo, useState } from 'react';
import type { RefObject } from 'react';
import { tickStepFor } from './clip-scale.ts';

// 按半屏左右分块。前后留缓冲，播放头移动时复用整组节点。
const STRIDE = 512;

interface TimelineTicksOptions {
  readonly className: string;
  readonly spacing: number;
  readonly active?: boolean;
  readonly format?: (time: number, step: number) => string;
}

function formatClipTick(time: number): string {
  const rounded = Math.round(time * 1000) / 1000;
  return rounded % 1 === 0 ? `${rounded}s` : `${rounded}`;
}

export function visibleTicks(duration: number, pps: number, step: number, left: number, width: number): number[] {
  const ticks: number[] = [];
  if (!(duration > 0 && pps > 0 && step > 0)) return ticks;
  const start = Math.max(0, Math.floor((left - STRIDE) / (step * pps)));
  const end = Math.min(duration, (left + width + 2 * STRIDE) / pps);
  for (let i = start; i * step < end - 1e-6; i += 1) ticks.push(Math.round(i * step * 1000) / 1000);
  if (end === duration) ticks.push(duration);
  return ticks;
}

export function useTimelineTicks(
  scroll: RefObject<HTMLDivElement | null>,
  duration: number,
  pps: number,
  options: TimelineTicksOptions,
) {
  const active = options.active ?? duration > 0;
  const [range, setRange] = useState({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el || !active) return;
    let previousLeft = -1;
    let previousWidth = -1;
    const measure = (): void => {
      const left = Math.floor(el.scrollLeft / STRIDE) * STRIDE;
      const width = el.clientWidth;
      if (left === previousLeft && width === previousWidth) return;
      previousLeft = left;
      previousWidth = width;
      setRange((prev) => (prev.left === left && prev.width === width ? prev : { left, width }));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    el.addEventListener('scroll', measure);
    return () => {
      el.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, [scroll, active]);

  const { className, spacing } = options;
  const format = options.format ?? formatClipTick;
  return useMemo(() => {
    const step = tickStepFor(pps, spacing);
    const times = visibleTicks(duration, pps, step, range.left, range.width);
    return times.map((time) => {
      const last = time === duration;
      const x = time * pps;
      // 末端标签向左排，避免撑出横向滚动条；挨得太近时只保留刻线。
      const label = last ? x >= 60 : (duration - time) * pps >= 100 || time === 0;
      const style = last
        ? { right: `calc(100% - ${x}px)`, borderLeft: 0, borderRight: '1px solid #333c48', paddingRight: 4 }
        : { left: x };
      return (
        <span className={className} key={`${time}-${last ? 'last' : 'tick'}`} style={style}>
          {label ? format(time, step) : null}
        </span>
      );
    });
  }, [className, duration, format, pps, range, spacing]);
}
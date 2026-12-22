// 剪辑区时间轴 dock 的高度记忆与顶部拖边缩放（从 ClipShell 抽出的原逻辑，行为不变）。
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { readStorage, writeStorage } from '../store/storage.ts';

export const TL_PREFS_KEY = 'anim.clip.timeline.v1';
export const TL_DEFAULT = 214;
const TL_MIN = 140;
const TL_MAX = 620;

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function readTimelineHeight(): number {
  const raw = readStorage(TL_PREFS_KEY);
  if (raw === null) return TL_DEFAULT;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.round(clamp(parsed, TL_MIN, TL_MAX)) : TL_DEFAULT;
}

export interface TimelineDockResize {
  readonly timelineH: number;
  readonly setTimelineH: (height: number) => void;
  readonly resizingTimeline: boolean;
  readonly onTlResizeDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onTlResizeMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onTlResizeUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
}

export function useTimelineDockResize(mainRef: RefObject<HTMLDivElement | null>): TimelineDockResize {
  const [timelineH, setTimelineH] = useState(readTimelineHeight);
  const [resizingTimeline, setResizingTimeline] = useState(false);
  const dragRef = useRef<{ readonly startY: number; readonly startH: number; readonly maxH: number } | null>(null);

  useEffect(() => {
    writeStorage(TL_PREFS_KEY, String(timelineH));
  }, [timelineH]);

  const onTlResizeDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    const avail = (mainRef.current?.clientHeight ?? 720) - 140;
    const maxH = Math.max(TL_MIN, Math.min(TL_MAX, avail));
    dragRef.current = { startY: event.clientY, startH: timelineH, maxH };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setResizingTimeline(true);
  };
  const onTlResizeMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (drag === null) return;
    const raw = drag.startH - (event.clientY - drag.startY);
    setTimelineH(Math.round(clamp(raw, TL_MIN, drag.maxH)));
  };
  const onTlResizeUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (dragRef.current === null) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      /* 指针已经丢了 */
    }
    setResizingTimeline(false);
  };

  return { timelineH, setTimelineH, resizingTimeline, onTlResizeDown, onTlResizeMove, onTlResizeUp };
}
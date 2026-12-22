// 片段内轴的缩放 / 适配 / 滚轮视图状态。
// 规则：
//   - 打开片段默认进入适配态，适配结果由 fitTimelinePps 按块平均宽下限决定；
//   - 适配态下 clip.duration 或实例块时长变化（例如导入长音频把 2s 占位撑到几分钟）
//     自动重新适配，避免 pps 停在短占位时的高值（旧 bug：400px/s × 286s = 11 万像素宽）；
//   - 用户手动缩放 / 拖块改时长会退出适配态，拖到一半尺子不跳；
//   - 普通竖向滚轮在有横向溢出时转横向滚动（长音频也能滚）。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import { clamp, xOf } from './clip-scale.ts';
import { fitTimelinePps } from './timeline-fit.ts';
import { attachTimelineWheel } from './timeline-wheel.ts';

export const CLIP_MIN_PPS = 0.5;
export const CLIP_MAX_PPS = 400;

export interface ClipTimelineViewOptions {
  readonly clip: ClipCore;
  readonly t: number;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly contentRef: RefObject<HTMLDivElement | null>;
}

export interface ClipTimelineView {
  readonly pps: number;
  readonly applyPps: (next: number, clientX?: number) => void;
  readonly fitToContent: () => void;
  readonly leaveFit: () => void;
}

function fitClipPps(clip: ClipCore, scrollRef: RefObject<HTMLDivElement | null>): number {
  const el = scrollRef.current;
  const viewportW = el === null ? 760 : Math.max(200, el.clientWidth - 20);
  return fitTimelinePps({
    viewportW,
    duration: clip.duration,
    blockDurs: clip.instances.map((item) => item.existence.dur),
    minPps: CLIP_MIN_PPS,
    maxPps: CLIP_MAX_PPS,
  });
}

function zoomedScrollLeft(
  el: HTMLDivElement,
  content: HTMLDivElement,
  current: number,
  next: number,
  t: number,
  clientX: number | undefined,
  duration: number,
): number {
  let anchorX = clientX;
  let anchorTime: number;
  if (anchorX !== undefined) {
    anchorTime = clamp((anchorX - content.getBoundingClientRect().left) / current, 0, duration);
  } else {
    const rect = el.getBoundingClientRect();
    const px = xOf(t, current);
    const inView = px >= el.scrollLeft && px <= el.scrollLeft + el.clientWidth;
    anchorX = rect.left + (inView ? px - el.scrollLeft + 10 : el.clientWidth / 2);
    anchorTime = inView ? t : clamp((el.scrollLeft + el.clientWidth / 2) / current, 0, duration);
  }
  const oldLeft = content.getBoundingClientRect().left;
  return Math.max(0, el.scrollLeft + (oldLeft - (anchorX - anchorTime * next)));
}

export function useClipTimelineView({ clip, t, scrollRef, contentRef }: ClipTimelineViewOptions): ClipTimelineView {
  const [pps, setPps] = useState(90);
  const ppsRef = useRef(pps);
  ppsRef.current = pps;
  const tRef = useRef(t);
  tRef.current = t;
  const autoFitRef = useRef(true);
  const seenRef = useRef<{ id: string; duration: number; blocks: string } | null>(null);

  const blockKey = clip.instances.map((item) => item.existence.dur).join('|');
  const fitPps = useCallback((): number => fitClipPps(clip, scrollRef), [clip, scrollRef]);

  useLayoutEffect(() => {
    const seen = seenRef.current;
    const idChanged = seen === null || seen.id !== clip.id;
    const changed = seen !== null && (seen.duration !== clip.duration || seen.blocks !== blockKey);
    seenRef.current = { id: clip.id, duration: clip.duration, blocks: blockKey };
    if (idChanged) autoFitRef.current = true;
    if (!idChanged && !(changed && autoFitRef.current)) return;
    const next = Math.round(fitPps());
    if (!idChanged && next === ppsRef.current) return;
    const el = scrollRef.current;
    if (el !== null) el.scrollLeft = 0;
    ppsRef.current = next;
    setPps(next);
  }, [blockKey, clip.duration, clip.id, fitPps, scrollRef]);

  /** 改缩放并把 `clientX`（不传则锚播放头）下的时刻钉在原地；手动缩放退出适配态。 */
  const applyPps = useCallback(
    (next: number, clientX?: number): void => {
      const clamped = clamp(Math.round(next), CLIP_MIN_PPS, CLIP_MAX_PPS);
      autoFitRef.current = false;
      const current = ppsRef.current;
      if (clamped === current) return;
      const el = scrollRef.current;
      const content = contentRef.current;
      if (el !== null && content !== null) {
        el.scrollLeft = zoomedScrollLeft(el, content, current, clamped, tRef.current, clientX, clip.duration);
      }
      ppsRef.current = clamped;
      setPps(clamped);
    },
    [clip.duration, contentRef, scrollRef],
  );

  const fitToContent = useCallback((): void => {
    autoFitRef.current = true;
    const el = scrollRef.current;
    if (el !== null) el.scrollLeft = 0;
    const next = Math.round(fitPps());
    ppsRef.current = next;
    setPps(next);
  }, [fitPps, scrollRef]);

  const leaveFit = useCallback((): void => {
    autoFitRef.current = false;
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el === null) return;
    return attachTimelineWheel(el, (factor, clientX) => {
      applyPps(ppsRef.current * factor, clientX);
    });
  }, [applyPps, scrollRef]);

  return { pps, applyPps, fitToContent, leaveFit };
}
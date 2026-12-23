// 片段内轴的缩放 / 适配 / 滚轮视图状态。
// 规则：
//   - 打开片段默认进入适配态，适配结果由 fitTimelinePps 按块平均宽下限决定；
//   - 适配态下 clip.duration 或实例块时长变化（例如导入长音频把 2s 占位撑到几分钟）
//     自动重新适配，避免 pps 停在短占位时的高值（旧 bug：400px/s × 286s = 11 万像素宽）；
//   - 用户手动缩放 / 拖块改时长会退出适配态，拖到一半尺子不跳；
//   - 普通竖向滚轮在有横向溢出时转横向滚动（长音频也能滚）。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import { clamp } from './clip-scale.ts';
import { fitTimelinePps } from './timeline-fit.ts';
import { attachTimelineWheel } from './timeline-wheel.ts';
import { TIMELINE_PAD_X, clampScrollLeft, zoomLeft } from './timeline-zoom.ts';

export const CLIP_MIN_PPS = 0.5;
export const CLIP_MAX_PPS = 400;
/** 片段内轴内容块在时长宽度之外额外留出的右缘宽度（末端标签 / 块边框），适配时要一并扣掉。 */
export const CLIP_CONTENT_EXTRA = 16;

export interface ClipTimelineViewOptions {
  readonly clip: ClipCore;
  readonly t: number;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
}

export interface ClipTimelineView {
  readonly pps: number;
  readonly applyPps: (next: number, clientX?: number) => void;
  readonly fitToContent: () => void;
  readonly leaveFit: () => void;
}

interface ClipViewState {
  readonly pps: number;
  readonly scrollLeft: number;
}

interface ClipAutoFitOptions {
  readonly clip: ClipCore;
  readonly blockKey: string;
  readonly fitPps: () => number;
  readonly ppsRef: MutableRefObject<number>;
  readonly autoFitRef: MutableRefObject<boolean>;
  readonly applyView: (next: ClipViewState) => void;
}

function fitClipPps(clip: ClipCore, scrollRef: RefObject<HTMLDivElement | null>): number {
  const el = scrollRef.current;
  const inset = TIMELINE_PAD_X * 2 + CLIP_CONTENT_EXTRA;
  const viewportW = el === null ? 760 - inset : Math.max(1, el.clientWidth - inset);
  return fitTimelinePps({
    viewportW,
    duration: clip.duration,
    blockDurs: clip.instances.map((item) => item.existence.dur),
    minPps: CLIP_MIN_PPS,
    maxPps: CLIP_MAX_PPS,
  });
}

/** 换片段 / clip 时长或块时长变化且仍在适配态时重新适配，并滚回左端。 */
function useClipAutoFit({
  clip,
  blockKey,
  fitPps,
  ppsRef,
  autoFitRef,
  applyView,
}: ClipAutoFitOptions): void {
  const seenRef = useRef<{ id: string; duration: number; blocks: string } | null>(null);
  useLayoutEffect(() => {
    const seen = seenRef.current;
    const idChanged = seen === null || seen.id !== clip.id;
    const changed = seen !== null && (seen.duration !== clip.duration || seen.blocks !== blockKey);
    seenRef.current = { id: clip.id, duration: clip.duration, blocks: blockKey };
    if (idChanged) autoFitRef.current = true;
    if (!idChanged && !(changed && autoFitRef.current)) return;
    const next = fitPps();
    if (!idChanged && Math.abs(next - ppsRef.current) < 1e-9) return;
    applyView({ pps: next, scrollLeft: 0 });
  }, [applyView, autoFitRef, blockKey, clip.duration, clip.id, fitPps, ppsRef]);
}

export function useClipTimelineView({ clip, t, scrollRef }: ClipTimelineViewOptions): ClipTimelineView {
  const [view, setView] = useState<ClipViewState>({ pps: 90, scrollLeft: 0 });
  const viewRef = useRef(view);
  const ppsRef = useRef(view.pps);
  const tRef = useRef(t);
  tRef.current = t;
  const autoFitRef = useRef(true);
  const blockKey = clip.instances.map((item) => item.existence.dur).join('|');
  const fitPps = useCallback((): number => fitClipPps(clip, scrollRef), [clip, scrollRef]);
  const applyView = useCallback((next: ClipViewState): void => {
    const current = viewRef.current;
    if (current.pps === next.pps && current.scrollLeft === next.scrollLeft) return;
    viewRef.current = next;
    ppsRef.current = next.pps;
    setView(next);
  }, []);

  // 新 pps 对应的内容宽度提交后再写 scrollLeft，避免被旧 scrollWidth 截断。
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el !== null) el.scrollLeft = view.scrollLeft;
  }, [scrollRef, view]);
  useClipAutoFit({ clip, blockKey, fitPps, ppsRef, autoFitRef, applyView });

  /** 改缩放并把 `clientX`（不传则锚播放头）下的时刻钉在原地；手动缩放退出适配态。 */
  const applyPps = useCallback(
    (next: number, clientX?: number): void => {
      const clamped = clamp(next, CLIP_MIN_PPS, CLIP_MAX_PPS);
      autoFitRef.current = false;
      const current = viewRef.current;
      if (Math.abs(clamped - current.pps) < 1e-9) return;
      const el = scrollRef.current;
      let scrollLeft = current.scrollLeft;
      if (el !== null) {
        const pointer = clientX === undefined ? undefined : clientX - el.getBoundingClientRect().left - el.clientLeft;
        const target = zoomLeft(current.scrollLeft, el.clientWidth, current.pps, clamped, clip.duration, tRef.current, pointer);
        scrollLeft = clampScrollLeft(target, clip.duration, clamped, el.clientWidth, CLIP_CONTENT_EXTRA);
      }
      applyView({ pps: clamped, scrollLeft });
    },
    [applyView, clip.duration, scrollRef],
  );

  const fitToContent = useCallback((): void => {
    autoFitRef.current = true;
    applyView({ pps: fitPps(), scrollLeft: 0 });
  }, [applyView, fitPps]);

  const leaveFit = useCallback((): void => {
    autoFitRef.current = false;
  }, []);

  const applyRef = useRef(applyPps);
  applyRef.current = applyPps;
  useEffect(() => {
    const el = scrollRef.current;
    if (el === null) return;
    return attachTimelineWheel(el, (factor, clientX) => {
      applyRef.current(viewRef.current.pps * factor, clientX);
    });
  }, [scrollRef]);

  return { pps: view.pps, applyPps, fitToContent, leaveFit };
}
// 主轴时间轨视图状态：适配（fitTimelinePps + block 平均宽下限）、连续缩放锚点、
// 首帧滚动位置延后写入（等新宽度提交）、视图恢复与 Ctrl+滚轮绑定。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject, RefObject } from 'react';
import { clamp } from './clip-scale.ts';
import { fitTimelinePps } from './timeline-fit.ts';
import { attachTimelineWheel } from './timeline-wheel.ts';
import { TIMELINE_PAD_X, clampScrollLeft, zoomLeft } from './timeline-zoom.ts';

/** 主轴时间轨的上次视图（缩放 + 横向滚动位置）；提到 ClipShell 持有，切片段内轴 / 总览后回来原样恢复。 */
export interface GlobalTimelineViewState {
  pps: number | null;
  autoFit: boolean;
  scrollLeft: number;
}

export interface GlobalViewOptions {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly viewStateRef: MutableRefObject<GlobalTimelineViewState>;
  readonly viewTotal: number;
  readonly filmT: number;
  readonly blockDurs: readonly number[];
}

export interface GlobalView {
  readonly pps: number;
  readonly minPps: number;
  readonly zoomTo: (next: number, anchorClientX?: number) => void;
  readonly fitAll: () => void;
  readonly leaveFit: () => void;
  readonly ppsRef: MutableRefObject<number>;
  readonly skipAutoScrollRef: MutableRefObject<boolean>;
}

const MIN_PPS = 0.5;
const MAX_PPS = 360;

interface PendingView {
  readonly pps: number;
  readonly autoFit: boolean;
  readonly scrollLeft: number;
}

interface ViewState {
  readonly pps: number;
  readonly autoFit: boolean;
  readonly ppsRef: MutableRefObject<number>;
  readonly pendingRef: MutableRefObject<PendingView | null>;
  readonly schedule: (next: PendingView) => void;
  readonly leaveFit: () => void;
  readonly skipAutoScrollRef: MutableRefObject<boolean>;
}

function useGlobalViewportWidth(scrollRef: RefObject<HTMLDivElement | null>): number {
  const [viewportW, setViewportW] = useState(0);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    const measure = (): void => setViewportW(element.clientWidth);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [scrollRef]);
  return viewportW;
}

/** 视图状态 + 待提交滚动目标：新 pps 的 DOM 宽度提交后，再由 layout effect 写 scrollLeft。 */
function useGlobalViewState(
  scrollRef: RefObject<HTMLDivElement | null>,
  viewStateRef: MutableRefObject<GlobalTimelineViewState>,
  savedView: GlobalTimelineViewState,
): ViewState {
  const [pps, setPps] = useState<number>(() => savedView.pps ?? 8);
  const [autoFit, setAutoFit] = useState<boolean>(() => (savedView.pps === null ? true : savedView.autoFit));
  const [scrollNonce, setScrollNonce] = useState(0);
  const ppsRef = useRef(pps);
  ppsRef.current = pps;
  const pendingRef = useRef<PendingView | null>(null);
  const restoredRef = useRef(false);
  const skipAutoScrollRef = useRef(savedView.pps !== null);

  const schedule = useCallback((next: PendingView): void => {
    pendingRef.current = next;
    ppsRef.current = next.pps;
    setPps(next.pps);
    setAutoFit(next.autoFit);
    setScrollNonce((value) => value + 1);
  }, []);

  // 回到时间轨时先把上次横向滚动位置放回去（pps 已在 useState 初始化里恢复，inner 宽度够）。
  useLayoutEffect(() => {
    if (restoredRef.current) return;
    const element = scrollRef.current;
    if (element === null) return;
    restoredRef.current = true;
    const savedLeft = viewStateRef.current.scrollLeft;
    if (savedLeft > 0) element.scrollLeft = savedLeft;
  }, [scrollRef, viewStateRef]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    const pending = pendingRef.current;
    if (element === null || pending === null) return;
    element.scrollLeft = pending.scrollLeft;
    pendingRef.current = null;
    viewStateRef.current.pps = pending.pps;
    viewStateRef.current.autoFit = pending.autoFit;
    viewStateRef.current.scrollLeft = element.scrollLeft;
  }, [autoFit, pps, scrollNonce, scrollRef, viewStateRef]);

  useLayoutEffect(() => {
    if (pendingRef.current !== null) return;
    viewStateRef.current.pps = pps;
    viewStateRef.current.autoFit = autoFit;
  }, [autoFit, pps, viewStateRef]);

  const leaveFit = useCallback((): void => {
    if (pendingRef.current !== null) pendingRef.current = { ...pendingRef.current, autoFit: false };
    viewStateRef.current.pps = ppsRef.current;
    viewStateRef.current.autoFit = false;
    setAutoFit(false);
  }, [viewStateRef]);

  return { pps, autoFit, ppsRef, pendingRef, schedule, leaveFit, skipAutoScrollRef };
}

interface GlobalZoomOptions {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly ppsRef: MutableRefObject<number>;
  readonly pendingRef: MutableRefObject<PendingView | null>;
  readonly schedule: (next: PendingView) => void;
  readonly viewTotal: number;
  readonly filmT: number;
  readonly fitPps: number;
}

function useGlobalZoomActions(options: GlobalZoomOptions): Pick<GlobalView, 'zoomTo' | 'fitAll'> {
  const { scrollRef, ppsRef, pendingRef, schedule, viewTotal, filmT, fitPps } = options;
  const fitRef = useRef(fitPps);
  fitRef.current = fitPps;
  const viewTotalRef = useRef(viewTotal);
  viewTotalRef.current = viewTotal;
  const filmTRef = useRef(filmT);
  filmTRef.current = filmT;

  /** 改缩放并把 `clientX`（不传则锚播放头 / 视口中心）下的时刻钉在原地。 */
  const zoomTo = useCallback(
    (next: number, anchorClientX?: number): void => {
      const clamped = clamp(next, Math.min(fitRef.current, MIN_PPS), MAX_PPS);
      const pending = pendingRef.current;
      const currentPps = pending?.pps ?? ppsRef.current;
      if (!(clamped > 0) || Math.abs(clamped - currentPps) <= 1e-9) return;
      const el = scrollRef.current;
      const currentLeft = pending?.scrollLeft ?? el?.scrollLeft ?? 0;
      const extent = viewTotalRef.current;
      let scrollLeft = currentLeft;
      if (el !== null && extent > 0) {
        const pointer = anchorClientX === undefined ? undefined : anchorClientX - el.getBoundingClientRect().left - el.clientLeft;
        const target = zoomLeft(currentLeft, el.clientWidth, currentPps, clamped, extent, filmTRef.current, pointer);
        scrollLeft = clampScrollLeft(target, extent, clamped, el.clientWidth);
      }
      schedule({ pps: clamped, autoFit: false, scrollLeft });
    },
    [pendingRef, ppsRef, schedule, scrollRef],
  );
  const fitAll = useCallback((): void => {
    schedule({ pps: fitRef.current, autoFit: true, scrollLeft: 0 });
  }, [schedule]);
  useEffect(() => {
    const el = scrollRef.current;
    if (el === null) return;
    return attachTimelineWheel(el, (factor, clientX) => {
      zoomTo(ppsRef.current * factor, clientX);
    });
  }, [ppsRef, scrollRef, zoomTo]);
  return { zoomTo, fitAll };
}

export function useGlobalTimelineView({
  scrollRef,
  viewStateRef,
  viewTotal,
  filmT,
  blockDurs,
}: GlobalViewOptions): GlobalView {
  const savedView = viewStateRef.current;
  const { pps, autoFit, ppsRef, pendingRef, schedule, leaveFit, skipAutoScrollRef } = useGlobalViewState(
    scrollRef,
    viewStateRef,
    savedView,
  );
  const viewportW = useGlobalViewportWidth(scrollRef);
  const usableW = viewportW > 0 ? Math.max(1, viewportW - TIMELINE_PAD_X * 2) : 0;
  const fitPps = useMemo(() => {
    if (!(viewTotal > 0) || !(usableW > 0)) return 8;
    return fitTimelinePps({
      viewportW: usableW,
      duration: viewTotal,
      blockDurs,
      minPps: MIN_PPS,
      maxPps: MAX_PPS,
    });
  }, [blockDurs, usableW, viewTotal]);

  useLayoutEffect(() => {
    if (!autoFit || !(viewTotal > 0) || !(usableW > 0)) return;
    if (Math.abs(pps - fitPps) <= 1e-9) return;
    schedule({ pps: fitPps, autoFit: true, scrollLeft: 0 });
  }, [autoFit, fitPps, pps, schedule, usableW, viewTotal]);

  const { zoomTo, fitAll } = useGlobalZoomActions({
    scrollRef,
    ppsRef,
    pendingRef,
    schedule,
    viewTotal,
    filmT,
    fitPps,
  });

  return {
    pps,
    minPps: Math.min(fitPps, MIN_PPS),
    zoomTo,
    fitAll,
    leaveFit,
    ppsRef,
    skipAutoScrollRef,
  };
}
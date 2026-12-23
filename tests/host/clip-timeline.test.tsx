// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tickStepFor, ticksOf } from '../../host/clip/clip-scale.ts';
import { keySnapTargets, snapKeyTime } from '../../host/clip/clip-drag.ts';
import { visibleTicks } from '../../host/clip/TimelineTicks.tsx';
import { clampScrollLeft, zoomLeft } from '../../host/clip/timeline-zoom.ts';
import {
  CLIP_CONTENT_EXTRA,
  useClipTimelineView,
  type ClipTimelineView,
} from '../../host/clip/useClipTimelineView.ts';
import { useGlobalTimelineView } from '../../host/clip/useGlobalTimelineView.ts';
import { emptyClip } from '../support/fixtures.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

describe('长时间轴', () => {
  it('缩放按指针、可见播放头、视口中心依次定位，扣除左侧留白', () => {
    expect(zoomLeft(100, 600, 10, 20, 200, 25, 310)).toBe(500);
    expect(zoomLeft(100, 600, 10, 20, 200, 25)).toBe(350);
    expect(zoomLeft(100, 600, 10, 20, 200, 95)).toBe(490);
    expect(zoomLeft(0, 600, 10, 5, 200, 25, 310)).toBe(0);
  });

  it('按视口生成刻度，跨窗口保持原点，最后一屏补上非整步片尾', () => {
    const step = tickStepFor(360);
    const end = 3600.1234;
    const ticks = visibleTicks(end, 360, step, 720000, 1024);
    expect(ticks.length).toBeLessThan(40);
    expect(ticks).toContain(2000.25);
    expect(ticks).not.toContain(0);
    expect(visibleTicks(end, 360, step, 1295000, 1024).at(-1)).toBe(end);
    expect(tickStepFor(0.02) * 0.02).toBeGreaterThanOrEqual(56);
  });

  it('拖动时仅检查吸附半径内的标尺，保持全量搜索的结果和顺序', () => {
    expect(ticksOf(3600.02, 0.25, 3599.9, 3601)).toEqual([3600, 3600.02]);
    const all = keySnapTargets(1.1234, 3598, 3600, 0.25);
    for (const raw of [0.01, 1500.12, 2511.1416, 3444.61, 3597.994]) {
      const at = raw + 1.1234;
      const near = keySnapTargets(1.1234, 3598, 3600, 0.25, at - 0.016, at + 0.016);
      expect(snapKeyTime(raw, near, 400)).toBe(snapKeyTime(raw, all, 400));
    }
  });

  it('片段内容额外宽度计入滚动上限与适配：fit 后不横向溢出', () => {
    const duration = 10;
    const viewportW = 920;
    const pps = (viewportW - 20 - CLIP_CONTENT_EXTRA) / duration;
    const content = duration * pps + CLIP_CONTENT_EXTRA;
    expect(content + 20).toBeCloseTo(viewportW, 9);
    expect(clampScrollLeft(999, duration, pps, viewportW, CLIP_CONTENT_EXTRA)).toBe(0);
  });
});

describe('片段内轴视图：连续缩放与延后写 scrollLeft', () => {
  let host: HTMLDivElement;
  let root: Root;
  let view: ClipTimelineView | null = null;

  function Track({ duration, t = 0 }: { duration: number; t?: number }) {
    const scroll = useRef<HTMLDivElement>(null);
    view = useClipTimelineView({ clip: emptyClip('intro', duration), t, scrollRef: scroll });
    return (
      <div
        ref={(el) => {
          scroll.current = el;
          if (el !== null) Object.defineProperty(el, 'clientWidth', { value: 920, configurable: true });
        }}
        data-pps={view.pps}
      />
    );
  }

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    view = null;
  });

  it('适配扣掉 16px 内容额外宽，滚轮连续累积不取整，适配能回左端', () => {
    act(() => root.render(<Track duration={10} />));
    const track = host.querySelector('div')!;
    expect(view!.pps).toBeCloseTo(88.4, 9);
    expect(10 * view!.pps + CLIP_CONTENT_EXTRA + 20).toBeCloseTo(920, 9);
    act(() => {
      for (let i = 0; i < 4; i += 1) {
        const event = new WheelEvent('wheel', { deltaY: -1 });
        Object.defineProperties(event, { ctrlKey: { value: true }, clientX: { value: 410 } });
        track.dispatchEvent(event);
      }
    });
    expect(view!.pps).toBeCloseTo(88.4 * Math.exp(0.006), 8);
    expect(track.scrollLeft).toBeCloseTo(400 * Math.expm1(0.006), 5);
    act(() => view!.fitToContent());
    expect(view!.pps).toBeCloseTo(88.4, 9);
    expect(track.scrollLeft).toBe(0);
  });
});

describe('主轴视图：连续缩放锚点与视图保存', () => {
  let host: HTMLDivElement;
  let root: Root;
  let saved: { current: { pps: number | null; autoFit: boolean; scrollLeft: number } };
  let trackPps = 0;

  function Track({ viewTotal, filmT = 0 }: { viewTotal: number; filmT?: number }) {
    const scroll = useRef<HTMLDivElement>(null);
    const viewRef = useRef({ pps: null as number | null, autoFit: true, scrollLeft: 0 });
    saved = viewRef;
    const view = useGlobalTimelineView({
      scrollRef: scroll,
      viewStateRef: viewRef,
      viewTotal,
      filmT,
      blockDurs: [10, 10],
    });
    trackPps = view.pps;
    return (
      <div
        ref={(el) => {
          scroll.current = el;
          if (el !== null) Object.defineProperty(el, 'clientWidth', { value: 920, configurable: true });
        }}
        data-pps={view.pps}
      />
    );
  }

  beforeEach(() => {
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = ResizeObserverStub;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('首次按 block 平均宽适配；连续小滚量不丢增量并同步保存', () => {
    act(() => root.render(<Track viewTotal={1000} />));
    const track = host.querySelector('div')!;
    expect(trackPps).toBeCloseTo(7.2, 9);
    expect(saved.current.pps).toBeCloseTo(7.2, 9);
    act(() => {
      for (let i = 0; i < 4; i += 1) {
        const event = new WheelEvent('wheel', { deltaY: -1 });
        Object.defineProperties(event, { ctrlKey: { value: true }, clientX: { value: 410 } });
        track.dispatchEvent(event);
      }
    });
    expect(trackPps).toBeCloseTo(7.2 * Math.exp(0.006), 8);
    expect(track.scrollLeft).toBeCloseTo(400 * Math.expm1(0.006), 4);
    expect(saved.current.pps).toBeCloseTo(trackPps, 8);
    expect(saved.current.autoFit).toBe(false);
  });
});
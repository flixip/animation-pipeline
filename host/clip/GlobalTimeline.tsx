// 主轴 · 全局时间轨视图：线性时间轴（刻度 / 节拍轨 / 紧凑片段轨），负责全局拍点和后续音轨等轨道。
// 和「总览」（大块 clip PPT 式首帧缩略图）共用同一份 project / filmT / 选中与进入回调；
// 这里所有横坐标都是严格线性 `t × pps`，不设最小块宽，保证拍点与片段边界对得上。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, MutableRefObject, PointerEvent as ReactPointerEvent } from 'react';
import type { Project } from '../../contract/schema/project.ts';
import type { ClipMeta } from './ClipMainAxis.tsx';
import { beatRound } from '../../runtime/beat.ts';
import { clipSpansOf } from './clip-spans.ts';
import { patchProjectAddBeat } from './beat-ops.ts';
import { clamp } from './clip-scale.ts';
import { TRANSITION_LABEL } from './clip-transition.ts';
import { BeatLane } from '../components/clip/BeatLane.tsx';
import type { BeatLaneBlock } from '../components/clip/BeatLane.tsx';
import { GlobalAudioLane, MAIN_AUDIO_ROW_H } from '../components/clip/GlobalAudioLane.tsx';
import { mainAudioEnd } from './audio-read.ts';

/** 主轴时间轨的上次视图（缩放 + 横向滚动位置）；提到 ClipShell 持有，切片段内轴 / 总览后回来原样恢复。 */
export interface GlobalTimelineViewState {
  pps: number | null;
  autoFit: boolean;
  scrollLeft: number;
}

export interface GlobalTimelineProps {
  readonly project: Project;
  readonly meta: Readonly<Record<string, ClipMeta>>;
  readonly currentFile: string | null;
  readonly filmT: number;
  readonly filmPlaying: boolean;
  readonly selectedBeatAt: number | null;
  readonly onSelectBeat: (at: number | null) => void;
  readonly onPick: (file: string) => void;
  readonly onEnter: (file: string) => void;
  readonly onSeekFilm: (filmT: number) => void;
  readonly onPreviewProject: (next: Project | null) => void;
  readonly onCommitProject: (next: Project, note: string) => Promise<string>;
  /** 主轨音频选中 id；null = 没选中音频。 */
  readonly selectedAudioId?: string | null;
  readonly onSelectAudio?: (id: string | null) => void;
  /** 不传则本组件自己记一份；ClipMainAxis 传入 ClipShell 的持久 ref。 */
  readonly viewRef?: MutableRefObject<GlobalTimelineViewState>;
}

/** 全片适配时允许压到很低的 pps（例如 377s 的长片适配到 ~2.8px/s）；放大上限留给拍点精修。 */
const MIN_PPS = 0.5;
const MAX_PPS = 360;
const PAD_X = 10;
/** 刻度行兼作拍点行：上面 20px 刻度文字，下面 14px 叠橙色拍点菱形（不再单独成轨）。 */
const RULER_H = 34;
const CLIP_ROW_H = 44;
const TICK_STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600] as const;

function tickStepForGlobal(pps: number): number {
  for (const step of TICK_STEPS) {
    if (step * pps >= 64) return step;
  }
  return TICK_STEPS[TICK_STEPS.length - 1] as number;
}

function formatTick(t: number, step: number): string {
  if (step >= 1) return `${Math.round(t)}s`;
  if (step >= 0.1) return `${t.toFixed(1)}s`;
  return `${t.toFixed(2)}s`;
}

function roundSeek(value: number): number {
  return Math.round(value * 1e4) / 1e4;
}

export function GlobalTimeline({
  project,
  meta,
  currentFile,
  filmT,
  filmPlaying,
  selectedBeatAt,
  onSelectBeat,
  onPick,
  onEnter,
  onSeekFilm,
  onPreviewProject,
  onCommitProject,
  selectedAudioId = null,
  onSelectAudio,
  viewRef,
}: GlobalTimelineProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const localViewRef = useRef<GlobalTimelineViewState>({ pps: null, autoFit: true, scrollLeft: 0 });
  const viewStateRef = viewRef ?? localViewRef;
  const savedView = viewStateRef.current;
  const [viewportW, setViewportW] = useState(0);
  const [pps, setPps] = useState<number>(() => savedView.pps ?? 8);
  const [autoFit, setAutoFit] = useState<boolean>(() => (savedView.pps === null ? true : savedView.autoFit));
  const [hint, setHint] = useState<string | null>(null);
  const restoredScrollRef = useRef(false);
  const skipAutoScrollRef = useRef(savedView.pps !== null);

  const { spans: segments, total } = useMemo(() => clipSpansOf(project, meta), [project, meta]);
  /** 主轨音频可能超出最后一段 clip：视图总宽按两者较大值算，保证音频块可见。 */
  const viewTotal = useMemo(() => Math.max(total, mainAudioEnd(project)), [project, total]);

  const blocks = useMemo<BeatLaneBlock[]>(
    () =>
      segments.map((segment) => ({
        start: segment.start,
        duration: segment.duration,
        transitionDur: segment.transition?.dur ?? 0,
      })),
    [segments],
  );

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    const measure = (): void => setViewportW(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // 回到时间轨时先把上次横向滚动位置放回去（pps 已在 useState 初始化里恢复，inner 宽度够）。
  useLayoutEffect(() => {
    if (restoredScrollRef.current) return;
    const element = scrollRef.current;
    if (element === null) return;
    restoredScrollRef.current = true;
    const savedLeft = viewStateRef.current.scrollLeft;
    if (savedLeft > 0) element.scrollLeft = savedLeft;
  }, [viewStateRef]);

  useEffect(() => {
    viewStateRef.current.pps = pps;
    viewStateRef.current.autoFit = autoFit;
  }, [viewStateRef, pps, autoFit]);

  const usableW = Math.max(60, viewportW - PAD_X * 2);
  const fitPps = useMemo(() => {
    if (!(viewTotal > 0) || !(usableW > 0)) return 8;
    return clamp(usableW / viewTotal, MIN_PPS, MAX_PPS);
  }, [viewTotal, usableW]);
  const minPps = Math.min(fitPps, MIN_PPS);

  useEffect(() => {
    if (autoFit) setPps(fitPps);
  }, [autoFit, fitPps]);

  const ppsRef = useRef(pps);
  ppsRef.current = pps;
  const fitRef = useRef(fitPps);
  fitRef.current = fitPps;
  const viewTotalRef = useRef(viewTotal);
  viewTotalRef.current = viewTotal;
  const filmTRef = useRef(filmT);
  filmTRef.current = filmT;

  /** 改缩放并把 `clientX`（不传则锚播放头 / 视口中心）下的时刻钉在原地。 */
  const zoomTo = useCallback((next: number, anchorClientX?: number): void => {
    const fit = fitRef.current;
    const clamped = clamp(next, Math.min(fit, MIN_PPS), MAX_PPS);
    const current = ppsRef.current;
    if (Math.abs(clamped - current) <= 1e-9) return;
    setAutoFit(false);
    const el = scrollRef.current;
    const inner = innerRef.current;
    const extent = viewTotalRef.current;
    if (el !== null && inner !== null && extent > 0) {
      let anchorX = anchorClientX;
      let anchorTime: number;
      if (anchorX !== undefined) {
        anchorTime = clamp((anchorX - inner.getBoundingClientRect().left) / current, 0, extent);
      } else {
        const rect = el.getBoundingClientRect();
        const px = filmTRef.current * current;
        const inView = px >= el.scrollLeft && px <= el.scrollLeft + el.clientWidth;
        anchorX = rect.left + PAD_X + (inView ? px - el.scrollLeft : el.clientWidth / 2);
        anchorTime = inView ? filmTRef.current : clamp((el.scrollLeft + el.clientWidth / 2) / current, 0, extent);
      }
      const oldLeft = inner.getBoundingClientRect().left;
      const nextLeft = Math.max(0, el.scrollLeft + (oldLeft - (anchorX - PAD_X - anchorTime * clamped)));
      el.scrollLeft = nextLeft;
      viewStateRef.current.scrollLeft = el.scrollLeft;
    }
    viewStateRef.current.pps = clamped;
    viewStateRef.current.autoFit = false;
    setPps(clamped);
  }, [viewStateRef]);
  const zoomRef = useRef(zoomTo);
  zoomRef.current = zoomTo;

  const fitAll = useCallback((): void => {
    viewStateRef.current.pps = fitRef.current;
    viewStateRef.current.autoFit = true;
    viewStateRef.current.scrollLeft = 0;
    setAutoFit(true);
    setPps(fitRef.current);
    setHint(null);
    if (scrollRef.current !== null) scrollRef.current.scrollLeft = 0;
  }, [viewStateRef]);

  // Ctrl+滚轮缩放（锚指针）；滚轮竖向转横向滚动（有横向溢出时）。
  useEffect(() => {
    const el = scrollRef.current;
    if (el === null) return;
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        zoomRef.current(ppsRef.current * Math.exp(-event.deltaY * 0.0015), event.clientX);
      } else if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && el.scrollWidth > el.clientWidth + 1) {
        event.preventDefault();
        el.scrollLeft += event.deltaY;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  /** 节拍轨 / 刻度自己触发的 seek：这次 filmT 变化不自动横滚，免得指针下的内容在拖动中途移位。 */
  const directSeekRef = useRef(false);
  const seekDirect = useCallback(
    (next: number): void => {
      directSeekRef.current = true;
      onSeekFilm(next);
    },
    [onSeekFilm],
  );

  // 播放 / 切段 / 点片段时让播放头留在视口里。
  useEffect(() => {
    if (directSeekRef.current) {
      directSeekRef.current = false;
      return;
    }
    // 从片段内轴 / 总览回来时保留上次拖动位置，不因为播放头在别处就抢滚回它。
    if (skipAutoScrollRef.current) {
      skipAutoScrollRef.current = false;
      return;
    }
    const el = scrollRef.current;
    if (el === null || !(total > 0)) return;
    const x = PAD_X + clamp(filmT, 0, total) * pps;
    const left = el.scrollLeft;
    const right = left + el.clientWidth;
    if (x < left + 16) el.scrollLeft = Math.max(0, x - 16);
    else if (x > right - 24) el.scrollLeft = Math.max(0, x - el.clientWidth * 0.2);
  }, [filmT, filmPlaying, pps, total]);

  const seekDragRef = useRef(false);
  const timeAtClientX = (clientX: number): number => {
    const inner = innerRef.current;
    if (inner === null) return 0;
    const rect = inner.getBoundingClientRect();
    return roundSeek(clamp((clientX - rect.left) / Math.max(pps, 1e-6), 0, total));
  };
  const onRulerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    seekDragRef.current = true;
    onSelectBeat(null);
    seekDirect(timeAtClientX(event.clientX));
  };
  const onRulerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!seekDragRef.current) return;
    seekDirect(timeAtClientX(event.clientX));
  };
  const onRulerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    seekDragRef.current = false;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* 指针已经丢了 */
    }
  };

  const commitAddBeat = (time: number, note: string): void => {
    let next: Project;
    try {
      next = patchProjectAddBeat(project, time, total);
    } catch (error) {
      setHint(error instanceof Error ? error.message : String(error));
      return;
    }
    setHint(null);
    void onCommitProject(next, note)
      .then(() => {
        onSelectBeat(time);
        setHint(null);
      })
      .catch((error: unknown) => {
        setHint(error instanceof Error ? error.message : String(error));
      });
  };
  const beatAtPlayhead = beatRound(clamp(filmT, 0, Math.max(total, 0)));
  const addBeatAtPlayhead = (): void => {
    commitAddBeat(beatAtPlayhead, `在播放头加拍点 ${beatAtPlayhead.toFixed(3)}s`);
  };
  /** 双击刻度行空白：在指针所在的线性时刻加拍点（拍点标记本身的双击会 stopPropagation）。 */
  const onRulerDoubleClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (total <= 0 || project.clips.length === 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-testid="clip-beat-marker"]') != null) return;
    event.preventDefault();
    const time = beatRound(timeAtClientX(event.clientX));
    commitAddBeat(time, `双击刻度添加拍点 ${time.toFixed(3)}s`);
  };

  const tickStep = tickStepForGlobal(pps);
  const ticks: number[] = [];
  if (total > 0) {
    for (let index = 0; index * tickStep <= total + 1e-9; index += 1) {
      ticks.push(roundSeek(index * tickStep));
    }
    const last = ticks[ticks.length - 1];
    if (last === undefined || total - last > tickStep * 0.25) ticks.push(roundSeek(total));
  }
  const playX = clamp(filmT, 0, Math.max(total, 0)) * pps;

  return (
    <div className="clip-gtl" data-testid="clip-global-timeline">
      <div className="clip-tl-bar clip-gtl-bar">
        <span className="clip-tl-hint">
          全局时间轨 · 点 / 拖刻度定位 · 双击刻度空白加拍点 · 单击片段选中 / 双击进入 · 下方音频轨可选中 / 拖动
        </span>
        {hint !== null ? (
          <span className="clip-tl-hint warn clip-gtl-hint" role="alert">
            {hint}
          </span>
        ) : null}
        <span className="clip-tl-grow" />
        <button
          type="button"
          className="clip-gtl-add"
          data-testid="clip-gtl-add-beat"
          disabled={total <= 0}
          title={`在当前播放头 ${beatAtPlayhead.toFixed(3)}s 加一个拍点`}
          onClick={addBeatAtPlayhead}
        >
          ＋ 在播放头加拍点
        </button>
        <div className="clip-tl-zoom">
          <button
            type="button"
            data-testid="clip-gtl-zoom-out"
            title="缩小时间轴"
            disabled={pps <= minPps + 1e-9}
            onClick={() => zoomTo(pps * 0.8)}
          >
            −
          </button>
          <button type="button" data-testid="clip-gtl-zoom-fit" title="把整部片适配进视口" onClick={fitAll}>
            适配
          </button>
          <button
            type="button"
            data-testid="clip-gtl-zoom-in"
            title="放大时间轴（也可以 Ctrl + 滚轮）"
            disabled={pps >= MAX_PPS - 1e-9}
            onClick={() => zoomTo(pps * 1.25)}
          >
            +
          </button>
        </div>
      </div>
      {project.clips.length === 0 || total <= 0 ? (
        <div className="clip-gtl-empty">还没有片段：先在片段列表或总览视图里新建 / 添加 clip</div>
      ) : (
        <div className="clip-gtl-body">
          <div className="clip-gtl-labels" aria-hidden="true">
            <div className="clip-gtl-lbl clip-gtl-lbl-ruler" style={{ height: RULER_H }}>
              时间
            </div>
            <div className="clip-gtl-lbl clip-gtl-lbl-clip" style={{ height: CLIP_ROW_H }}>
              片段
            </div>
            <div className="clip-gtl-lbl clip-gtl-lbl-audio" style={{ height: MAIN_AUDIO_ROW_H }}>
              音频
            </div>
          </div>
          <div
            className="clip-gtl-scroll"
            data-testid="clip-axis-scroll"
            ref={scrollRef}
            style={{ paddingTop: 6, paddingLeft: PAD_X, paddingRight: PAD_X }}
            onScroll={(event) => {
              viewStateRef.current.scrollLeft = event.currentTarget.scrollLeft;
            }}
          >
            <div className="clip-gtl-inner" ref={innerRef} style={{ width: Math.max(viewTotal * pps, 1) }}>
              <div
                className="clip-gtl-ruler"
                data-testid="clip-gtl-ruler"
                style={{ height: RULER_H }}
                title="点 / 拖刻度定位播放头；双击空白添加拍点"
                onPointerDown={onRulerDown}
                onPointerMove={onRulerMove}
                onPointerUp={onRulerUp}
                onPointerCancel={onRulerUp}
                onDoubleClick={onRulerDoubleClick}
              >
                {ticks.map((tick) => (
                  <span key={`tick-${tick}`} className="clip-gtl-tick" style={{ left: tick * pps }}>
                    {formatTick(tick, tickStep)}
                  </span>
                ))}
                <BeatLane
                  overlay
                  className="clip-gtl-beat-lane"
                  project={project}
                  blocks={blocks}
                  total={total}
                  pps={pps}
                  selectedBeatAt={selectedBeatAt}
                  onSelectBeat={onSelectBeat}
                  onSeek={seekDirect}
                  onPreviewProject={onPreviewProject}
                  onCommitProject={onCommitProject}
                />
              </div>
              <div className="clip-gtl-clip-row" style={{ height: CLIP_ROW_H }}>
                {segments.map((segment, index) => {
                  const left = segment.start * pps;
                  const width = Math.max(segment.duration * pps, 2);
                  const active = segment.file === currentFile;
                  const progress =
                    filmT <= segment.start
                      ? 0
                      : filmT >= segment.start + segment.duration
                        ? 1
                        : segment.duration > 0
                          ? (filmT - segment.start) / segment.duration
                          : 0;
                  const showName = width >= 30;
                  const showDur = width >= 72;
                  const prevId = index > 0 ? (segments[index - 1]?.clipId ?? '上一段') : '上一段';
                  return (
                    <div
                      key={segment.file}
                      className="clip-gtl-clip"
                      data-testid="clip-gtl-clip"
                      data-clip={segment.file}
                      data-active={active ? '1' : undefined}
                      style={{ left, width }}
                      title={`${segment.clipId} · ${segment.start.toFixed(2)}–${(segment.start + segment.duration).toFixed(2)}s（${segment.duration.toFixed(2)}s）· 单击选中 / 双击进入片段`}
                      onClick={() => onPick(segment.file)}
                      onDoubleClick={() => onEnter(segment.file)}
                    >
                      {progress > 0 ? (
                        <span className="clip-gtl-clip-fill" style={{ width: `${Math.round(progress * 1000) / 10}%` }} />
                      ) : null}
                      {showName ? <span className="clip-gtl-clip-name">{segment.clipId}</span> : null}
                      {showDur ? <span className="clip-gtl-clip-dur">{segment.duration.toFixed(2)}s</span> : null}
                      {segment.transition === undefined ? null : (
                        <button
                          type="button"
                          className="clip-gtl-trans"
                          data-testid="clip-gtl-transition"
                          data-kind={segment.transition.kind}
                          title={`${prevId} → ${segment.clipId}：${TRANSITION_LABEL[segment.transition.kind]} ${segment.transition.dur}s（点它看属性）`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onPick(segment.file);
                          }}
                          onDoubleClick={(event) => event.stopPropagation()}
                        >
                          ⋈
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <GlobalAudioLane
                project={project}
                pps={pps}
                selectedAudioId={selectedAudioId}
                onSelectAudio={(id) => onSelectAudio?.(id)}
                onCommitProject={onCommitProject}
                onError={setHint}
              />
              <div className="clip-gtl-playhead" style={{ left: playX }} aria-hidden="true">
                <span className="clip-gtl-knob" />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
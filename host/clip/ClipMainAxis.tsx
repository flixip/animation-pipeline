// 主轴（全片片段区）双视图：
//   - 时间轨（默认）：线性全局时间轴（刻度行叠拍点 / 紧凑片段轨），负责拍点编辑与后续音轨；
//   - 总览：clip PPT 式大块 + 首帧缩略图，只做全局浏览 / 进入片段 / 看转场，不再承载拍点编辑。
// 两个视图共用 project / filmT / 选中与进入回调，视图选择记在 localStorage。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { ClipCore, CoreTransition } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import type { Prototype } from '../../contract/schema/prototype.ts';
import type { Material } from '../../contract/types.ts';
import type { WriterTarget } from '../store/dispatch.ts';
import { readStorage, writeStorage } from '../store/storage.ts';
import { ClipAxisBlock } from '../components/clip/ClipAxisBlock.tsx';
import type { ClipAxisThumbContext } from '../components/clip/ClipAxisThumb.tsx';
import { GlobalTimeline } from './GlobalTimeline.tsx';
import type { GlobalTimelineViewState } from './GlobalTimeline.tsx';
import { useProtoTextures } from './hooks/useProtoTextures.ts';
import { clipSpansOf } from './clip-spans.ts';
import { TRANSITION_LABEL } from './clip-transition.ts';

export interface ClipMeta {
  readonly duration: number;
  readonly transitionIn?: CoreTransition;
  readonly missing?: boolean;
}

export interface ClipMainAxisProps {
  readonly project: Project;
  /** 全片各段文档（顺序与 project.clips 一致）；加载中为 null，缩略图先显示块底色。 */
  readonly clips: readonly ClipCore[] | null;
  readonly prototypes: readonly Prototype[];
  readonly target: WriterTarget | null;
  readonly materials: ReadonlyMap<string, Material>;
  readonly materialErrors: ReadonlyMap<string, string>;
  readonly currentFile: string | null;
  readonly meta: Readonly<Record<string, ClipMeta>>;
  /** 全片播放时刻（主轴成片预览与片段内轴共用）；块内进度按它算。 */
  readonly filmT?: number;
  readonly filmPlaying?: boolean;
  /** 切到某一段（留在主轴，右栏看它的片段属性）。 */
  readonly onPick: (file: string) => void;
  /** 进入某一段的片段内轴。 */
  readonly onEnter: (file: string) => void;
  /** 节拍：当前选中的拍点（全片秒）与操作回调。 */
  readonly selectedBeatAt?: number | null;
  readonly onSelectBeat?: (at: number | null) => void;
  readonly onSeekFilm?: (filmT: number) => void;
  readonly onPreviewProject?: (next: Project | null) => void;
  readonly onCommitProject?: (next: Project, note: string) => Promise<string>;
  /** 主轨音频选中 id 与选择回调（时间轨音频行用）。 */
  readonly selectedAudioId?: string | null;
  readonly onSelectAudio?: (id: string | null) => void;
  /** 时间轨上次的缩放 / 横向滚动位置（由 ClipShell 持有，切片段内轴或总览回来恢复）。 */
  readonly timelineViewRef?: MutableRefObject<GlobalTimelineViewState>;
}

/** 缝隙 2px：两个 clip 之间收窄到 1–2px；转场按钮用绝对定位压在缝上并向两侧交叠。 */
const SEAM_PX = 2;
/** 总览块密度：块宽 = max(duration * pps, MIN_BLOCK_PX)。pps 按视口适配算（长片会压到很小）；
 *  短块保底宽度按块高 128 的 16:9 画幅算（228px），总览卡片比例和 PPT 页缩略图一致，不再是方卡。 */
const MIN_PPS = 1;
const MAX_PPS = 160;
const MIN_BLOCK_PX = 228;

type AxisView = 'timeline' | 'overview';
const VIEW_STORAGE_KEY = 'anim.clip.axisView.v1';

function loadAxisView(): AxisView {
  return readStorage(VIEW_STORAGE_KEY) === 'overview' ? 'overview' : 'timeline';
}

export function ClipMainAxis({
  project,
  clips,
  prototypes,
  target,
  materials,
  materialErrors,
  currentFile,
  meta,
  filmT = 0,
  filmPlaying = false,
  onPick,
  onEnter,
  selectedBeatAt = null,
  onSelectBeat,
  onSeekFilm,
  onPreviewProject,
  onCommitProject,
  selectedAudioId = null,
  onSelectAudio,
  timelineViewRef,
}: ClipMainAxisProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState<AxisView>(loadAxisView);
  const [width, setWidth] = useState(0);
  const [pps, setPps] = useState(MIN_PPS);
  const textures = useProtoTextures(prototypes, target);
  const thumb = useMemo<ClipAxisThumbContext>(
    () => ({
      project,
      prototypes,
      materials,
      materialErrors,
      resolveTexture: textures.resolve,
      textureVersion: textures.version,
    }),
    [project, prototypes, materials, materialErrors, textures.resolve, textures.version],
  );

  const switchView = (next: AxisView): void => {
    setView(next);
    writeStorage(VIEW_STORAGE_KEY, next);
  };

  // 总览视图横向滚动容器宽度：切回总览时重新挂载，需要重新测量。
  useEffect(() => {
    if (view !== 'overview') return;
    const element = scrollRef.current;
    if (element === null) return;
    const measure = (): void => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [view]);

  const metas = project.clips.map((entry) => meta[entry.file]);
  const known = metas.every((item) => item !== undefined);
  const { starts, total } = clipSpansOf(project, meta);
  const count = project.clips.length;
  const beatCount = project.beats?.beats.length ?? 0;
  const beatBpm = project.beats?.bpm;

  // 总览：pps 按容器宽度 / 总时长适配（只在 [MIN_PPS, MAX_PPS] 夹取）；单块宽度再按 MIN_BLOCK_PX（128 高的 16:9≈228px）兜底。
  // 这样 55 段 377s 的长片每块 228×128（和 PPT 页缩略图同比例、一屏约 4 段），而不是被 56px/s 下限撑到 300–400px。
  useEffect(() => {
    if (view !== 'overview') return;
    if (!(width > 0) || count === 0) return;
    const seams = Math.max(0, count - 1) * SEAM_PX;
    const raw = total > 0 ? (width - 24 - seams) / total : MAX_PPS;
    setPps(Math.min(Math.max(raw, MIN_PPS), MAX_PPS));
  }, [view, width, total, count]);

  // 滚轮竖向滚动 → 横向滚动（有横向溢出时才接管，避免吃掉页面正常滚动）。
  useEffect(() => {
    if (view !== 'overview') return;
    const el = scrollRef.current;
    if (el === null) return;
    const onWheel = (event: WheelEvent): void => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [view]);

  // 总览：正在播放/换段时把当前块滚进视口（已完整可见就不动）。
  let activeIndex = 0;
  for (let i = 0; i < metas.length; i += 1) {
    const duration = metas[i]?.duration ?? 0;
    if (duration > 0 && filmT >= (starts[i] ?? 0) + duration - 1e-6) {
      activeIndex = Math.min(i + 1, count - 1);
    }
  }
  useEffect(() => {
    if (view !== 'overview') return;
    const el = scrollRef.current;
    if (el === null || count === 0) return;
    const block = el.querySelector<HTMLElement>(`[data-axis-index="${activeIndex}"]`);
    if (block === null) return;
    const b = block.getBoundingClientRect();
    const v = el.getBoundingClientRect();
    const pad = 12;
    if (b.left < v.left) el.scrollLeft = Math.max(0, el.scrollLeft - (v.left - b.left + pad));
    else if (b.right > v.right) {
      el.scrollLeft =
        activeIndex === count - 1
          ? el.scrollWidth - el.clientWidth
          : el.scrollLeft + (b.right - v.right + pad);
    }
  }, [view, activeIndex, count, width, pps, filmT]);

  const canTimeline =
    onSelectBeat !== undefined &&
    onSeekFilm !== undefined &&
    onPreviewProject !== undefined &&
    onCommitProject !== undefined;

  return (
    <div className="clip-tl clip-axis" data-testid="clip-main-axis" data-view={view}>
      <div className="clip-tl-bar">
        <strong className="clip-tl-title">主轴</strong>
        <div className="clip-axis-view-switch" role="tablist" aria-label="主轴视图" data-testid="clip-axis-view-switch">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'timeline'}
            data-testid="clip-axis-view-timeline"
            data-on={view === 'timeline' ? '1' : undefined}
            title="线性全局时间轴：刻度（上面叠拍点）、紧凑片段轨（拍点在刻度上点 / 拖）"
            onClick={() => switchView('timeline')}
          >
            时间轨
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'overview'}
            data-testid="clip-axis-view-overview"
            data-on={view === 'overview' ? '1' : undefined}
            title="总览：clip PPT 式大块 + 首帧缩略图，只做全局浏览 / 进入片段 / 看转场"
            onClick={() => switchView('overview')}
          >
            总览
          </button>
        </div>
        {view === 'overview' ? (
          <span
            className="clip-tl-hint"
            title="全片片段总览（不在这里编辑拍点）；切到「时间轨」做全局拍点 / 时间线操作"
          >
            {known
              ? `全片 ${count} 段 · ${total.toFixed(2)}s · 首帧总览 · 点「进入」/ 双击块进片段轴 · 点 ⋈ 看转场`
              : '读取片段时长…'}
          </span>
        ) : null}
        <span className="clip-tl-grow" />
        {currentFile === null ? null : (
          <button
            type="button"
            className="clip-tl-back"
            onClick={() => onEnter(currentFile)}
            title="进入当前片段的片段内轴"
          >
            进入当前片段 →
          </button>
        )}
        <button
          type="button"
          className="clip-axis-beat-chip"
          data-testid="clip-beat-chip"
          title="项目级节拍：整部片一份，供时间轨、时间轴吸附与 PPT 拍点分组使用；点击切到时间轨编辑拍点"
          onClick={() => {
            if (canTimeline) switchView('timeline');
          }}
        >
          节拍 {beatCount}
          {beatBpm !== undefined ? ` · ${beatBpm} BPM` : ''}
        </button>
        <span className="clip-tl-dur">{total.toFixed(2)}s</span>
      </div>

      {view === 'timeline' && canTimeline ? (
        <GlobalTimeline
          project={project}
          meta={meta}
          currentFile={currentFile}
          filmT={filmT}
          filmPlaying={filmPlaying}
          selectedBeatAt={selectedBeatAt}
          onSelectBeat={onSelectBeat}
          onPick={onPick}
          onEnter={onEnter}
          onSeekFilm={onSeekFilm}
          onPreviewProject={onPreviewProject}
          onCommitProject={onCommitProject}
          selectedAudioId={selectedAudioId}
          onSelectAudio={onSelectAudio}
          viewRef={timelineViewRef}
        />
      ) : (
        <div className="clip-tl-scroll clip-axis-scroll" data-testid="clip-axis-scroll" ref={scrollRef}>
          {count === 0 ? (
            <div className="clip-tl-empty">还没有片段：左栏「片段」点「＋ 新建」开一段</div>
          ) : (
            <div className="clip-axis-strip">
              <div className="clip-axis-blocks">
                {project.clips.map((entry, index) => {
                  const info = meta[entry.file];
                  const duration = info?.duration ?? 0;
                  const blockW = Math.max(duration > 0 ? duration * pps : MIN_BLOCK_PX, MIN_BLOCK_PX);
                  const transition = info?.transitionIn;
                  const active = entry.file === currentFile;
                  const prev = index > 0 ? project.clips[index - 1] : undefined;
                  return (
                    <div className="clip-axis-item" key={entry.file}>
                      {index > 0 ? (
                        info === undefined ? (
                          <span className="clip-axis-seam" />
                        ) : transition === undefined ? (
                          <span className="clip-axis-seam" title="硬切">
                            <span className="clip-axis-cut" />
                          </span>
                        ) : (
                          <span className="clip-axis-seam">
                            <button
                              type="button"
                              className="clip-axis-seam-trans"
                              data-testid="clip-axis-transition"
                              data-kind={transition.kind}
                              title={`${prev?.clip ?? '上一段'} → ${entry.clip}：${TRANSITION_LABEL[transition.kind]} ${transition.dur}s（点它看属性）`}
                              onClick={() => onPick(entry.file)}
                            >
                              <span className="clip-axis-trans">⋈</span>
                              <span className="clip-axis-trans-dur">{transition.dur}s</span>
                            </button>
                          </span>
                        )
                      ) : null}
                      <ClipAxisBlock
                        clipId={entry.clip}
                        index={index}
                        active={active}
                        start={starts[index] ?? 0}
                        duration={info === undefined ? null : duration}
                        filmT={filmT}
                        playing={filmPlaying}
                        width={blockW}
                        insetLeft={index > 0 && transition !== undefined}
                        clip={clips?.[index] ?? null}
                        thumb={thumb}
                        onPick={() => onPick(entry.file)}
                        onEnter={() => onEnter(entry.file)}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
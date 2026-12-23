// 剪辑时间轴（片段内轴）：一条轨道一个实例，块 = 存在，块里画 -->| 渐入 / o---o 动作段 / |--> 渐出 / ♦ 关键帧。
//
// 交互语义（与"block = 存在"一致，拖动手感对齐旧 BehaviorTrack / track-drag）：
//   - 拖块身：在轨道内左右挪整段存在（关键帧相对位置不动）；位移 ≤3px 视为点击不写盘；
//     往右拖过片尾自动延长 clip.duration；
//   - 鼠标离开原轨道行（26px 带）：块**脱轨**，纵向 1:1 吸附在鼠标上；松手**吸回最近的行**，
//     上下行序 = 图层层级 z（第一行最前），回吸用 130ms 过渡，落盘后不闪回；
//   - 拖左缘：改出生时刻，右端不动；拖右缘：改存在时长（过片尾同样自动延长）；两端不脱轨；
//   - 拖 ♦：挪关键帧（可跨帧，吸附块两端与标尺刻度；叠到已有帧上时右下角 toast 说明原因）；点 ♦ 选中并把播放头放到那一刻；
//   - Esc 取消当前拖拽并回到起拖前；拖拽过程只 `preview()`（不写盘），松手才 `commit()`。
// 缩放：打开/切片段默认 fit 到坞宽；Ctrl+滚轮锚指针缩放；按钮缩放锚播放头。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { ClipCore, ClipInstance } from '../../contract/schema/clip-core.ts';
import { CoreEditError, moveCoreCameraKey } from '../app/core-edit.ts';
import { movedFrameSelection } from '../app/core-frame-locks.ts';
import { nearestBeat } from '../../runtime/beat.ts';
import type { BeatLoopRange } from '../../runtime/beat.ts';
import {
  KEY_SNAP_PX,
  dragExistenceLeft,
  dragExistenceMove,
  dragExistenceRight,
  dragKeyTarget,
  dragKeyTo,
  snapKeyTime,
} from './clip-drag.ts';
import { clamp, tOf, tickStepFor, ticksOf, xOf } from './clip-scale.ts';
import { round4 } from './clip-ops.ts';
import { assignLane, ensureExplicitLanes, laneDropConflict, resolveLanes } from './clip-lanes.ts';
import { nearestRowBandIndex } from './clip-z.ts';
import { ClipBlock, ROW_DIVIDER, ROW_H, rowHeightOf } from './ClipBlock.tsx';
import { ClipFrameLockButton } from './ClipFrameLockButton.tsx';
import type { ClipToastKind } from './ClipToast.tsx';
import { ClipAudioRow } from '../components/clip/ClipAudioLane.tsx';
import { ClipTimelinePlayhead } from './ClipTimelinePlayhead.tsx';
import { useTimelineTicks } from './TimelineTicks.tsx';
import { CLIP_CONTENT_EXTRA, useClipTimelineView } from './useClipTimelineView.ts';

export interface ClipTimelineProps {
  readonly clip: ClipCore;
  /** 播放头（clip 内绝对秒）。 */
  readonly t: number;
  readonly selectedId: string | null;
  /** 子轨音频选中 id；null = 没选中音频。 */
  readonly selectedAudioId?: string | null;
  readonly onSelectAudio?: (id: string | null) => void;
  /** 选中的关键帧（相对选中的那个实例出生时刻的局部秒）；null = 没选中任何一帧。 */
  readonly selectedKey: number | null;
  /** 多选帧（Ctrl 点选，最多两帧）；selectedKey 是最后选中的主帧。 */
  readonly selectedKeys?: readonly number[];
  readonly playing: boolean;
  readonly onSelect: (id: string | null) => void;
  readonly onSelectKey: (t: number | null) => void;
  readonly onSelectKeys?: (keys: readonly number[]) => void;
  readonly onToggleKey?: (t: number) => void;
  readonly onNotify?: (message: string, kind?: ClipToastKind) => void;
  readonly onSeek: (t: number) => void;
  readonly onPreview: (next: ClipCore) => void;
  readonly onCommit: (next: ClipCore, note: string) => void;
  readonly onBackToMain: () => void;
  /** 时间轴上的「◆ 打关键帧」按钮（原顶部工具栏迁到这里）。 */
  readonly pinDisabled?: boolean;
  readonly pinPending?: boolean;
  readonly pinTitle?: string;
  readonly onPinKey?: () => void;
  readonly pinLabel?: string;
  /** 自动落帧复选框：勾选后拖画布 / 改数值 / 拖镜头时，当前时刻没帧就直接写一颗关键帧。 */
  readonly autoKey: boolean;
  readonly onToggleAutoKey: (next: boolean) => void;
  /** 镜头是否选中（选中时时间轴上的 ♦ 高亮、顶部按钮改成打镜头帧）。 */
  readonly cameraSelected: boolean;
  readonly selectedCameraKey: number | null;
  readonly cameraPendingT?: number | null;
  readonly onSelectCamera: () => void;
  readonly onSelectCameraKey: (t: number | null) => void;
  /** 本段 clip 内的项目拍点（clip 绝对秒）；用于标尺刻度、参考线与拖动吸附。 */
  readonly beatTimes?: readonly number[];
  /** 本段 clip 内的循环拍点（clip 绝对秒）：标尺上以循环环标记区分。 */
  readonly loopBeatTimes?: readonly number[];
  /** 本段 clip 内的循环区间：标尺底部高亮显示。 */
  readonly loopRanges?: readonly BeatLoopRange[];
  /** 把当前选中的关键帧 / 镜头帧一键对齐到最近拍点。 */
  readonly onAlignBeat?: () => void;
  /** 把本段子轨所有音频起点一键对齐到最近拍点。 */
  readonly onAlignAudioBeat?: () => void;
}

interface DragState {
  readonly kind: 'move' | 'left' | 'right' | 'key';
  readonly id: string;
  readonly keyFrom?: number;
  readonly keySelection?: readonly number[];
  keyNow?: number;
  readonly startX: number;
  readonly startY: number;
  readonly orig: ClipInstance;
  readonly startClip: ClipCore;
  /** 起拖前的原始 clip（没写实 lane）；Esc / 取消时原样还回去，不把临时排轨当修改。 */
  readonly rawStartClip: ClipCore;
  readonly origRow: number;
  readonly origRowRect: { readonly top: number; readonly bottom: number } | null;
  readonly rowsEl: HTMLDivElement | null;
  readonly pps: number;
  readonly tickStep: number;
  moved: boolean;
  /** 这一步最新产出的合法文档；没有成功移动过就是 undefined。 */
  last?: ClipCore;
  /** 整块拖拽：当前是否已脱轨跟手 / 跟手位移 / 松手将落入的显示行。 */
  detached: boolean;
  dy: number;
  dropRow: number;
  cleanup: () => void;
}

interface CamKeyDrag {
  readonly pointerId: number;
  readonly keyFrom: number;
  keyNow: number;
  readonly startX: number;
  readonly startClip: ClipCore;
  readonly pps: number;
  readonly tickStep: number;
  moved: boolean;
  last?: ClipCore;
  cleanup: () => void;
}

interface DragView {
  readonly id: string;
  readonly dy: number;
  readonly detached: boolean;
  readonly dropRow: number;
  /** 目标轨道该时段已有别的块：松手会退回原轨道并给原因。 */
  readonly blocked: boolean;
  /** 松手回吸中：允许 transform 过渡滑回目标行。 */
  readonly dropping: boolean;
}

const NOTE: Record<string, string> = {
  move: '挪存在块',
  left: '改出生时刻',
  right: '改存在时长',
  key: '拖关键帧',
};

/** 点击容差（px）：小于等于这个位移只算点选，不预览也不写盘（旧 track-drag 口径）。 */
const CLICK_SLOP = 3;
/** 松手后回吸到最近行的过渡时长（与 CSS transition 130ms 对齐）。 */
const SNAP_MS = 140;

export function ClipTimeline({
  clip,
  t,
  selectedId,
  selectedAudioId = null,
  onSelectAudio,
  selectedKey,
  selectedKeys = [],
  playing,
  onSelect,
  onSelectKey,
  onSelectKeys,
  onToggleKey,
  onNotify,
  onSeek,
  onPreview,
  onCommit,
  onBackToMain,
  pinDisabled = true,
  pinPending = false,
  pinTitle,
  onPinKey,
  pinLabel = '◆ 打关键帧',
  autoKey,
  onToggleAutoKey,
  cameraSelected,
  selectedCameraKey,
  cameraPendingT = null,
  onSelectCamera,
  onSelectCameraKey,
  beatTimes = [],
  loopBeatTimes = [],
  loopRanges = [],
  onAlignBeat,
  onAlignAudioBeat,
}: ClipTimelineProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const rowsRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const camDragRef = useRef<CamKeyDrag | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const pendingSnapCommitRef = useRef<(() => void) | null>(null);
  const { pps, applyPps, fitToContent, leaveFit } = useClipTimelineView({ clip, t, scrollRef });
  const ticks = useTimelineTicks(scrollRef, clip.duration, pps, { className: 'clip-tl-tick', spacing: 56 });
  const layout = useMemo(() => resolveLanes(clip), [clip]);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dragView, setDragView] = useState<DragView | null>(null);
  const [dragHint, setDragHint] = useState<string | null>(null);
  const showError = (message: string): void => {
    if (onNotify !== undefined) onNotify(message, 'warn');
    else setDragHint(message);
  };

  const flushSnapback = (): void => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
    const commit = pendingSnapCommitRef.current;
    pendingSnapCommitRef.current = null;
    if (commit !== null) commit();
    setDragView(null);
  };
  const flushRef = useRef(flushSnapback);
  flushRef.current = flushSnapback;

  // 换片段：清掉上一段的拖拽 / 吸附计时；缩放、适配与滚动位置由 useClipTimelineView 重置。
  useLayoutEffect(() => {
    dragRef.current?.cleanup();
    dragRef.current = null;
    camDragRef.current?.cleanup();
    camDragRef.current = null;
    if (snapTimerRef.current !== null) window.clearTimeout(snapTimerRef.current);
    snapTimerRef.current = null;
    pendingSnapCommitRef.current = null;
    setDragging(null);
    setDragView(null);
    setDragHint(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip.id]);

  useEffect(
    () => () => {
      dragRef.current?.cleanup();
      dragRef.current = null;
      camDragRef.current?.cleanup();
      camDragRef.current = null;
      if (snapTimerRef.current !== null) window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
      pendingSnapCommitRef.current = null;
    },
    [],
  );

  // 播放时让播放头留在视口里。
  useEffect(() => {
    if (!playing) return;
    const el = scrollRef.current;
    if (el === null) return;
    const x = xOf(t, pps);
    if (x < el.scrollLeft + 4 || x > el.scrollLeft + el.clientWidth - 28) {
      el.scrollLeft = Math.max(0, x - el.clientWidth * 0.2);
    }
  }, [playing, t, pps]);

  const secAt = (clientX: number): number => {
    const element = contentRef.current;
    if (element === null) return 0;
    return clamp(tOf(clientX - element.getBoundingClientRect().left, pps), 0, clip.duration);
  };

  const seekRef = useRef(false);
  const onSeekDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    seekRef.current = true;
    dragRef.current = null;
    onSeek(secAt(event.clientX));
  };
  const onSeekMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!seekRef.current) return;
    onSeek(secAt(event.clientX));
  };
  const onSeekUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    seekRef.current = false;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* 指针已经丢了 */
    }
  };

  const cancelDrag = (drag: DragState): void => {
    if (dragRef.current !== drag) return;
    drag.cleanup();
    dragRef.current = null;
    if (drag.last !== undefined) onPreview(drag.rawStartClip);
    setDragging(null);
    setDragView(null);
    setDragHint(null);
  };

  const onDragMove = (drag: DragState, event: PointerEvent): void => {
    if (dragRef.current !== drag) return;
    const dxPx = event.clientX - drag.startX;
    const dyPx = event.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(dxPx, dyPx) <= CLICK_SLOP) return;
      drag.moved = true;
      leaveFit();
      setDragging(`${drag.kind}:${drag.id}`);
    }
    if (drag.kind === 'move') {
      if (Math.abs(dxPx) > CLICK_SLOP) {
        try {
          const snap = beatTimes.length > 0 ? { beats: beatTimes, pps: drag.pps } : undefined;
          const next = dragExistenceMove(drag.last ?? drag.startClip, drag.orig, dxPx / drag.pps, snap);
          drag.last = next;
          setDragHint(null);
          onPreview(next);
        } catch (error) {
          if (!(error instanceof CoreEditError)) throw error;
          showError(error.message);
        }
      }
      // 脱轨判定：鼠标离开块起拖时所在行的纵向带（行高按实际 DOM，可能是 26 或 40）。
      const rect = drag.origRowRect;
      const detached = rect !== null && (event.clientY < rect.top || event.clientY > rect.bottom);
      const dy = detached ? dyPx : 0;
      let dropRow = Math.max(0, drag.origRow);
      if (drag.rowsEl !== null) {
        const rowEls = Array.from(drag.rowsEl.children).filter(
          (el): el is HTMLElement => el instanceof HTMLElement && el.classList.contains('clip-tl-row'),
        );
        const bands = rowEls.map((el) => {
          const r = el.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom };
        });
        dropRow = nearestRowBandIndex(bands, event.clientY);
      }
      drag.detached = detached;
      drag.dy = dy;
      drag.dropRow = dropRow;
      const blocked = detached && laneDropConflict(drag.last ?? drag.startClip, drag.id, dropRow) !== null;
      setDragView((prev) => {
        if (
          prev !== null &&
          prev.dropping === false &&
          prev.id === drag.id &&
          prev.dy === dy &&
          prev.detached === detached &&
          prev.dropRow === dropRow &&
          prev.blocked === blocked
        ) {
          return prev;
        }
        return { id: drag.id, dy, detached, dropRow, blocked, dropping: false };
      });
      return;
    }
    const dt = dxPx / drag.pps;
    const orig = drag.orig;
    const base = drag.last ?? drag.startClip;
    try {
      let next: ClipCore;
      const snap = beatTimes.length > 0 ? { beats: beatTimes, pps: drag.pps } : undefined;
      if (drag.kind === 'left') {
        next = dragExistenceLeft(base, orig, dt, snap);
      } else if (drag.kind === 'right') {
        next = dragExistenceRight(base, orig, dt, snap);
      } else {
        if (drag.keyNow === undefined || drag.keyFrom === undefined) return;
        const to = dragKeyTarget(base, orig, drag.keyFrom, dt, drag.pps, drag.tickStep, KEY_SNAP_PX, beatTimes);
        if (Math.abs(to - drag.keyNow) < 1e-6) return;
        next = dragKeyTo(base, drag.id, drag.keyNow, to);
        drag.keyNow = to;
        if (onSelectKeys !== undefined && drag.keySelection !== undefined && drag.keySelection.length > 1) {
          onSelectKeys(movedFrameSelection(drag.orig, drag.keyFrom, drag.keySelection, round4(to - drag.keyFrom), to));
        } else {
          onSelectKey(to);
        }
      }
      drag.last = next;
      setDragHint(null);
      onPreview(next);
    } catch (error) {
      // 落到已有帧同一时刻 / 越界 / 动作起止互跨：保住上一个合法状态，右下角 toast 说明原因。
      if (!(error instanceof CoreEditError)) throw error;
      showError(error.message);
    }
  };

  const onDragFinish = (drag: DragState, cancelled: boolean): void => {
    if (dragRef.current !== drag) return;
    drag.cleanup();
    if (cancelled) {
      dragRef.current = null;
      if (drag.last !== undefined) onPreview(drag.rawStartClip);
      setDragging(null);
      setDragView(null);
      setDragHint(null);
      return;
    }
    if (drag.kind !== 'move') {
      dragRef.current = null;
      setDragging(null);
      setDragView(null);
      setDragHint(null);
      if (drag.last === undefined) return;
      onCommit(drag.last, NOTE[drag.kind] ?? '改存在块');
      return;
    }
    if (!drag.moved) {
      dragRef.current = null;
      setDragging(null);
      setDragView(null);
      return;
    }
    dragRef.current = null;
    setDragHint(null);
    const baseFinal = drag.last ?? drag.startClip;
    let finalClip = baseFinal;
    let movedLane = false;
    let blocked = false;
    if (drag.detached && drag.dropRow !== drag.origRow) {
      try {
        finalClip = assignLane(baseFinal, drag.id, drag.dropRow);
        movedLane = true;
      } catch (error) {
        if (!(error instanceof CoreEditError)) throw error;
        blocked = true;
        showError(error.message);
      }
    }
    const snapRow = blocked ? drag.origRow : drag.dropRow;
    const changed = drag.last !== undefined || movedLane;
    const note = movedLane ? '移到另一条轨道' : '挪存在块';
    setDragging(null);
    if (drag.detached) {
      // 松手回吸：先用 transform 过渡把块从鼠标处滑到目标轨道；过渡结束后再落盘（轨道 + z 同步过去，不闪回）。
      const rowEls = drag.rowsEl === null
        ? []
        : Array.from(drag.rowsEl.children).filter(
            (el): el is HTMLElement => el instanceof HTMLElement && el.classList.contains('clip-tl-row'),
          );
      const targetRect = rowEls[snapRow]?.getBoundingClientRect();
      const targetDy = targetRect !== undefined && drag.origRowRect !== null ? targetRect.top - drag.origRowRect.top : 0;
      setDragView({ id: drag.id, dy: targetDy, detached: false, dropRow: snapRow, blocked: false, dropping: true });
      pendingSnapCommitRef.current = () => {
        if (changed) onCommit(finalClip, note);
      };
      snapTimerRef.current = window.setTimeout(() => {
        const commit = pendingSnapCommitRef.current;
        pendingSnapCommitRef.current = null;
        snapTimerRef.current = null;
        setDragView(null);
        if (commit !== null) commit();
      }, SNAP_MS);
      return;
    }
    setDragView(null);
    if (changed) onCommit(finalClip, note);
  };

  const onBlockDown = (event: ReactPointerEvent<HTMLDivElement>, instance: ClipInstance): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (snapTimerRef.current !== null) {
      flushRef.current();
      return;
    }
    if (dragRef.current !== null) return;
    const target = event.target as HTMLElement;
    const mark = target.dataset.drag;
    const keyFrom = mark === 'key' ? Number(target.dataset.keyT ?? '0') : undefined;
    if (keyFrom !== undefined && (event.ctrlKey || event.metaKey)) {
      if (selectedId !== instance.id) onSelect(instance.id);
      onToggleKey?.(keyFrom);
      return;
    }
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const keepSelection = keyFrom !== undefined && selectedKeys.some((key) => Math.abs(key - keyFrom) <= 1e-6);
    if (!keepSelection) onSelect(instance.id);
    const kind: DragState['kind'] =
      mark === 'left' ? 'left' : mark === 'right' ? 'right' : mark === 'key' ? 'key' : 'move';
    if (keyFrom !== undefined) {
      if (keepSelection) onSelectKeys?.([...selectedKeys.filter((key) => Math.abs(key - keyFrom) > 1e-6), keyFrom]);
      else onSelectKey(keyFrom);
      onSeek(instance.existence.at + keyFrom);
    }
    setDragHint(null);
    const baseClip = ensureExplicitLanes(clip);
    const startInstance = baseClip.instances.find((item) => item.id === instance.id) ?? instance;
    const rowEl = event.currentTarget.closest<HTMLElement>('.clip-tl-row');
    const rect = rowEl?.getBoundingClientRect() ?? null;
    const origRow = resolveLanes(baseClip).rowOf.get(instance.id) ?? 0;
    const drag: DragState = {
      kind,
      id: instance.id,
      keyFrom,
      keySelection: keyFrom !== undefined ? selectedKeys : undefined,
      keyNow: keyFrom,
      startX: event.clientX,
      startY: event.clientY,
      orig: startInstance,
      startClip: baseClip,
      rawStartClip: clip,
      origRow,
      origRowRect: rect === null ? null : { top: rect.top, bottom: rect.bottom },
      rowsEl: rowsRef.current,
      pps,
      tickStep: tickStepFor(pps),
      moved: false,
      detached: false,
      dy: 0,
      dropRow: Math.max(0, origRow),
      cleanup: () => {},
    };
    const move = (ev: PointerEvent): void => onDragMove(drag, ev);
    const up = (): void => onDragFinish(drag, false);
    const cancel = (): void => onDragFinish(drag, true);
    const key = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      cancelDrag(drag);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    drag.cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
    };
    dragRef.current = drag;
  };

  const onCamKeyDown = (event: ReactPointerEvent<HTMLButtonElement>, keyT: number): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectCamera();
    onSelectCameraKey(keyT);
    onSeek(keyT);
    setDragHint(null);
    if (camDragRef.current !== null) return;
    const drag: CamKeyDrag = {
      pointerId: event.pointerId,
      keyFrom: keyT,
      keyNow: keyT,
      startX: event.clientX,
      startClip: clip,
      pps,
      tickStep: tickStepFor(pps),
      moved: false,
      cleanup: () => {},
    };
    const move = (ev: PointerEvent): void => {
      if (camDragRef.current !== drag) return;
      const dx = ev.clientX - drag.startX;
      if (!drag.moved) {
        if (Math.abs(dx) <= CLICK_SLOP) return;
        drag.moved = true;
        leaveFit();
      }
      const base = drag.last ?? drag.startClip;
      const raw = clamp(round4(drag.keyFrom + dx / drag.pps), 0, base.duration);
      const radius = KEY_SNAP_PX / drag.pps + 0.001;
      const targets = [...ticksOf(base.duration, drag.tickStep, raw - radius, raw + radius), ...beatTimes];
      const to = snapKeyTime(raw, targets, drag.pps);
      if (Math.abs(to - drag.keyNow) <= 1e-6) return;
      try {
        const next = moveCoreCameraKey(base, drag.keyNow, to);
        drag.last = next;
        drag.keyNow = to;
        setDragHint(null);
        onSelectCameraKey(to);
        onSeek(to);
        onPreview(next);
      } catch (error) {
        if (!(error instanceof CoreEditError)) throw error;
        showError(error.message);
      }
    };
    const finish = (cancelled: boolean): void => {
      if (camDragRef.current !== drag) return;
      drag.cleanup();
      camDragRef.current = null;
      setDragHint(null);
      if (cancelled) {
        if (drag.last !== undefined) onPreview(drag.startClip);
        onSelectCameraKey(drag.keyFrom);
        onSeek(drag.keyFrom);
        return;
      }
      if (drag.moved && drag.last !== undefined) onCommit(drag.last, '挪镜头帧');
    };
    const up = (): void => finish(false);
    const cancel = (): void => finish(true);
    const key = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      finish(true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    drag.cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
    };
    camDragRef.current = drag;
  };

  const width = xOf(clip.duration, pps) + CLIP_CONTENT_EXTRA;
  const cameraKeys = clip.camera?.keys?.map((key) => key.t) ?? [];
  const selectedInstance = selectedId === null ? undefined : clip.instances.find((item) => item.id === selectedId);
  const selectedAbs =
    cameraSelected && selectedCameraKey !== null
      ? selectedCameraKey
      : selectedInstance !== undefined && selectedKey !== null
        ? selectedInstance.existence.at + selectedKey
        : null;
  const alignBeats =
    selectedAbs === null
      ? []
      : cameraSelected || selectedInstance === undefined
        ? beatTimes
        : beatTimes.filter(
            (beat) =>
              beat >= selectedInstance.existence.at - 1e-6 &&
              beat <= selectedInstance.existence.at + selectedInstance.existence.dur + 1e-6,
          );
  const near = selectedAbs === null ? null : nearestBeat(selectedAbs, alignBeats);
  const beatAligned = near !== null && Math.abs(near.delta) <= 0.005;
  const beatStatus =
    near !== null
      ? beatAligned
        ? `拍点 ${near.beat.toFixed(2)}s ✓`
        : `距拍点 ${near.delta > 0 ? '+' : ''}${near.delta.toFixed(2)}s`
      : beatTimes.length > 0 && selectedAbs !== null
        ? '本段无拍点'
        : null;
  const alignDisabled = onAlignBeat === undefined || near === null || Math.abs(near.delta) <= 1e-4;

  return (
    <div className="clip-tl" data-testid="clip-timeline">
      <div className="clip-tl-bar">
        <button type="button" className="clip-tl-back" onClick={onBackToMain} title="回到主轴（全片片段序列）">
          ← 主轴
        </button>
        <strong className="clip-tl-title">{clip.id}</strong>
        <span
          className="clip-tl-help"
          title="拖块左右挪存在（同轨碰到邻块会停在边缘）· 上下拖换轨道（上轨在前/下轨在后，目标时段冲突会退回；最下面始终留一条空轨，拖进去可新建一条最下层轨道）· 拖两端改时长 · 拖 ♦ 挪关键帧 · 拖播放头定位"
          aria-label="时间轴操作说明"
        >
          ?
        </span>
        {dragHint === null ? null : (
          <span className="clip-tl-hint warn" role="alert" title={dragHint}>
            {dragHint}
          </span>
        )}
        <span className="clip-tl-grow" />
        <label
          className="clip-tl-auto"
          data-on={autoKey ? '1' : '0'}
          title="勾选后：拖画布 / 改数值 / 拖镜头时，只要当前时刻没有关键帧，就在播放头自动写一颗（不再只留未落帧预览）；不勾选保持手动打帧"
        >
          <input
            type="checkbox"
            data-testid="clip-auto-key"
            checked={autoKey}
            onChange={(event) => onToggleAutoKey(event.target.checked)}
            onClick={(event) => event.currentTarget.blur()}
          />
          <span>自动落帧</span>
        </label>
        <button
          type="button"
          className={`clip-tl-pin${pinPending ? ' pending' : ''}`}
          data-testid="clip-pin-key"
          disabled={pinDisabled}
          title={pinTitle}
          onClick={onPinKey}
        >
          {pinLabel}
        </button>
        <ClipFrameLockButton clip={clip} instance={selectedInstance ?? null} selectedKeys={selectedKeys}
          onCommit={onCommit} onNotify={onNotify} />
        {beatStatus !== null ? (
          <span
            className={`clip-tl-beat-status${beatAligned ? ' on' : ''}`}
            data-testid="clip-beat-status"
            title="选中的关键帧 / 镜头帧距最近项目拍点的偏差（有拍点时拖关键帧、存在块边缘与镜头帧会在 6px 内吸附）"
          >
            {beatStatus}
          </span>
        ) : null}
        <button
          type="button"
          className="clip-tl-beat-align"
          data-testid="clip-align-beat"
          disabled={alignDisabled}
          title={
            near !== null && selectedAbs !== null
              ? `把选中的${cameraSelected ? '镜头帧' : '关键帧'}从 ${selectedAbs.toFixed(3)}s 对齐到拍点 ${near.beat.toFixed(3)}s`
              : '先选中关键帧或镜头帧，且当前片段 / 实例范围内有项目拍点'
          }
          onClick={onAlignBeat}
        >
          对齐拍点
        </button>
        <button
          type="button"
          className="clip-tl-beat-align"
          data-testid="clip-audio-align-beat"
          disabled={onAlignAudioBeat === undefined || (clip.audio?.length ?? 0) === 0 || beatTimes.length === 0}
          title="把本段子轨所有音频起点对齐到最近拍点（0.5s 内）；拖动音频起点 6px 内自动吸附拍点"
          onClick={onAlignAudioBeat}
        >
          音频对拍
        </button>
        <span className="clip-tl-zoom">
          <button type="button" title="缩小（Ctrl+滚轮）" onClick={() => applyPps(pps / 1.4)}>
            −
          </button>
          <button
            type="button"
            title="适配：尽量把整段放进视口；块平均宽低于可读下限时停在当前缩放，从左端起排、可横向滚动"
            onClick={fitToContent}
          >
            适配
          </button>
          <button type="button" title="放大（Ctrl+滚轮）" onClick={() => applyPps(pps * 1.4)}>
            ＋
          </button>
        </span>
        <span className="clip-tl-dur">{clip.duration.toFixed(2)}s</span>
      </div>
      <div className="clip-tl-scroll" ref={scrollRef}>
        <div className="clip-tl-content" ref={contentRef} style={{ width }}>
          <div
            className={`clip-tl-ruler${beatTimes.length > 0 ? ' has-beats' : ''}`}
            onPointerDown={onSeekDown}
            onPointerMove={onSeekMove}
            onPointerUp={onSeekUp}
            onPointerCancel={onSeekUp}
          >
            {loopRanges.map((range) => (
              <span
                key={`loop-range-${range.start}-${range.end}`}
                className="clip-tl-loop-range"
                data-testid="clip-tl-loop-range"
                data-start={range.start}
                data-end={range.end}
                style={{
                  left: xOf(range.start, pps),
                  width: Math.max(0, xOf(range.end, pps) - xOf(range.start, pps)),
                }}
                title={`循环区间 ${range.start.toFixed(3)}–${range.end.toFixed(3)}s（循环拍点起，到同段下一拍 / 片尾）`}
              />
            ))}
            {ticks}
            {beatTimes.map((beat) => {
              const isLoop = loopBeatTimes.some((time) => Math.abs(time - beat) <= 1e-4);
              return (
                <span
                  key={`beat-mark-${beat}`}
                  className={`clip-tl-beat-mark${isLoop ? ' is-loop' : ''}`}
                  data-testid="clip-tl-beat-mark"
                  data-beat-t={beat}
                  data-loop={isLoop ? '1' : undefined}
                  style={{ left: xOf(beat, pps) }}
                  title={`${isLoop ? '循环拍点' : '项目拍点'} ${beat.toFixed(3)}s（点它定位播放头；拖关键帧 / 块边缘 / 镜头帧会在 6px 内吸附）`}
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.preventDefault();
                    event.stopPropagation();
                    onSeek(beat);
                  }}
                />
              );
            })}
          </div>
          {beatTimes.length > 0 ? (
            <div className="clip-tl-beat-guides" aria-hidden="true">
              {beatTimes.map((beat) => (
                <span key={`beat-guide-${beat}`} style={{ left: xOf(beat, pps) }} />
              ))}
            </div>
          ) : null}
          <div
            className={`clip-tl-cam-lane${cameraSelected ? ' on' : ''}${cameraKeys.length === 0 ? ' empty' : ''}${
              cameraKeys.length > 0 && Math.abs((cameraKeys[0] as number) - 0) <= 0.02 ? ' key-at-zero' : ''
            }`}
            data-testid="camera-lane"
            title="镜头轨（片段级）：点空白选中镜头并把播放头放到那里；拖镜头节点挪镜头帧；双击空白选中镜头"
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              if ((event.target as HTMLElement).closest('[data-cam-key]')) return;
              event.preventDefault();
              event.stopPropagation();
              onSelectCamera();
              onSeek(secAt(event.clientX));
            }}
            onDoubleClick={(event) => {
              event.preventDefault();
              onSelectCamera();
            }}
          >
            <span className="clip-tl-cam-label">
              <svg className="clip-tl-cam-glyph" width="15" height="11" viewBox="0 0 15 11" aria-hidden="true">
                <path d="M1 3.1h7.6a1 1 0 0 1 1 1v4.8a1 1 0 0 1-1 1H1a1 1 0 0 1-1-1V4.1a1 1 0 0 1 1-1Z" fill="none" stroke="currentColor" strokeWidth="1" />
                <circle cx="5.3" cy="6.5" r="1.65" fill="currentColor" />
                <path d="M9.8 5.3 13.8 3v5.9L9.8 6.7Z" fill="none" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
              </svg>
              镜头
            </span>
            <div className="clip-tl-cam-stage">
              <span className="clip-tl-cam-track" />
              {cameraKeys.slice(1).map((keyT, index) => {
                const prev = cameraKeys[index] as number;
                return (
                  <span
                    key={`cam-path-${prev}-${keyT}`}
                    className="clip-tl-cam-path"
                    style={{ left: xOf(prev, pps), width: Math.max(0, xOf(keyT, pps) - xOf(prev, pps)) }}
                  />
                );
              })}
              {cameraKeys.map((keyT) => (
                <button
                  key={keyT}
                  type="button"
                  className={`clip-tl-cam-key${
                    cameraSelected && selectedCameraKey !== null && Math.abs(keyT - selectedCameraKey) <= 1e-6 ? ' on' : ''
                  }`}
                  data-cam-key={keyT}
                  data-key-t={keyT}
                  style={{ left: xOf(keyT, pps) }}
                  title={`镜头帧 ${keyT.toFixed(2)}s · 拖它改时间`}
                  onPointerDown={(event) => onCamKeyDown(event, keyT)}
                />
              ))}
              {cameraPendingT !== null && !cameraKeys.some((keyT) => Math.abs(keyT - cameraPendingT) <= 1e-6) ? (
                <span
                  className="clip-tl-cam-key pending"
                  style={{ left: xOf(cameraPendingT, pps) }}
                  title={`未落镜头帧 ${cameraPendingT.toFixed(2)}s（右栏点「在播放头打镜头帧」记录）`}
                />
              ) : null}
            </div>
          </div>
          <div
            className="clip-tl-rows"
            ref={rowsRef}
            onPointerDown={(event) => {
              if (event.target !== event.currentTarget) return;
              onSelect(null);
              onSeek(secAt(event.clientX));
            }}
          >
            {layout.rows.map((row, rowIndex) => {
              const rowH = row.instances.reduce((max, item) => Math.max(max, rowHeightOf(item)), 0);
              return (
                <div
                  className="clip-tl-row"
                  key={row.lane}
                  data-lane={row.lane}
                  data-row-index={rowIndex}
                  data-row-blocks={row.instances.length}
                  data-drop={
                    dragView !== null && !dragView.dropping && dragView.detached && dragView.dropRow === rowIndex
                      ? dragView.blocked
                        ? 'blocked'
                        : '1'
                      : undefined
                  }
                  style={{ height: rowH + ROW_DIVIDER }}
                >
                  {row.instances.map((instance) => {
                    const view = dragView !== null && dragView.id === instance.id ? dragView : null;
                    return (
                      <ClipBlock
                        key={instance.id}
                        instance={instance}
                        pps={pps}
                        selected={instance.id === selectedId}
                        selectedKey={selectedKey}
                        selectedKeys={selectedKeys}
                        dragging={dragging !== null && dragging.endsWith(`:${instance.id}`)}
                        offsetY={view?.dy ?? 0}
                        detached={view?.detached ?? false}
                        dropping={view?.dropping ?? false}
                        fillHeight={rowH}
                        onDown={onBlockDown}
                      />
                    );
                  })}
                </div>
              );
            })}
            {layout.rows.length > 0 ? (
              <div
                className="clip-tl-row clip-tl-spare-row"
                data-spare="1"
                data-testid="clip-tl-spare-row"
                data-row-index={layout.rows.length}
                data-row-blocks={0}
                data-drop={
                  dragView !== null && !dragView.dropping && dragView.detached && dragView.dropRow === layout.rows.length
                    ? '1'
                    : undefined
                }
                style={{ height: ROW_H + ROW_DIVIDER }}
                title="空轨：把存在块拖到这里可新建一条最下层轨道"
              />
            ) : null}
            {clip.instances.length === 0 ? (
              <div className="clip-tl-empty">还没有存在块：左侧「素材」里加一个实例</div>
            ) : null}
          </div>
          <ClipAudioRow clip={clip} pps={pps} beatTimes={beatTimes} selectedAudioId={selectedAudioId} onSelectAudio={onSelectAudio} onCommit={onCommit} onError={(message) => { if (message !== null) showError(message); }} />
          <ClipTimelinePlayhead t={t} pps={pps} onSeekDown={onSeekDown} onSeekMove={onSeekMove} onSeekUp={onSeekUp} />
        </div>
      </div>
    </div>
  );
}
// 主轴片段块右缘拖拽调时长：拖动中只出本地预览（不写盘），松手提交一次；拖到下限再往左夹住并提示。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, MutableRefObject, PointerEvent as ReactPointerEvent, SetStateAction } from 'react';
import { trimClipDuration } from './clip-meta.ts';

export interface ClipTrimPreview {
  readonly file: string;
  readonly duration: number;
}

export interface ClipTrimOptions {
  readonly pps: number;
  readonly onCommit: (file: string, duration: number, note: string) => Promise<void>;
  readonly onHint: (message: string | null) => void;
  /** 开始手拖：退出自动适配，冻结当前缩放。 */
  readonly onManualStart: () => void;
}

interface DragState {
  readonly file: string;
  readonly startX: number;
  readonly startDur: number;
  readonly startPps: number;
  readonly minDur: number;
  readonly capture: HTMLElement;
  readonly pointerId: number;
  last: number;
  clamped: boolean;
}

interface DragEnv {
  readonly optionsRef: MutableRefObject<ClipTrimOptions>;
  readonly dragRef: MutableRefObject<DragState | null>;
  readonly cancelRef: MutableRefObject<(() => void) | null>;
  readonly setPreview: Dispatch<SetStateAction<ClipTrimPreview | null>>;
  readonly setResizingFile: (file: string | null) => void;
}

const CLAMP_HINT = '该clip已无法缩短';

/** 绑定 window 级指针监听：move 只更新预览/提示，松手按最后一次结果提交一次。 */
function attachTrimListeners(env: DragEnv, drag: DragState): void {
  const { optionsRef, dragRef, cancelRef, setPreview, setResizingFile } = env;
  const move = (ev: PointerEvent): void => {
    if (dragRef.current !== drag) return;
    const opt = optionsRef.current;
    const result = trimClipDuration(drag.startDur, (ev.clientX - drag.startX) / drag.startPps, drag.minDur);
    drag.last = result.duration;
    drag.clamped = result.clamped;
    opt.onHint(result.clamped ? CLAMP_HINT : null);
    setPreview(Math.abs(result.duration - drag.startDur) > 1e-9 ? { file: drag.file, duration: result.duration } : null);
  };
  const finish = (commit: boolean): void => {
    if (dragRef.current !== drag) return;
    dragRef.current = null;
    cancelRef.current = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    try {
      if (drag.capture.hasPointerCapture(drag.pointerId)) drag.capture.releasePointerCapture(drag.pointerId);
    } catch {
      /* 指针已经丢了 */
    }
    setResizingFile(null);
    const opt = optionsRef.current;
    if (!commit) {
      setPreview(null);
      opt.onHint(null);
      return;
    }
    if (drag.clamped) opt.onHint(CLAMP_HINT);
    if (Math.abs(drag.last - drag.startDur) > 1e-9) {
      const keepUntilDone = (): void => {
        if (dragRef.current !== null) return;
        setPreview((cur) => (cur !== null && cur.file === drag.file && Math.abs(cur.duration - drag.last) <= 1e-9 ? null : cur));
      };
      opt.onCommit(drag.file, drag.last, `拖拽片段时长 ${drag.last}s`).then(keepUntilDone, (error: unknown) => {
        keepUntilDone();
        opt.onHint(error instanceof Error ? error.message : String(error));
      });
    } else {
      setPreview(null);
    }
  };
  const onUp = (): void => finish(true);
  const onCancel = (): void => finish(false);
  cancelRef.current = () => finish(false);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
}

export interface ClipTrimModel {
  readonly preview: ClipTrimPreview | null;
  readonly resizingFile: string | null;
  readonly beginTrim: (event: ReactPointerEvent<HTMLElement>, file: string, startDur: number, minDur: number) => void;
}

export function useClipTrim(options: ClipTrimOptions): ClipTrimModel {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const [preview, setPreview] = useState<ClipTrimPreview | null>(null);
  const [resizingFile, setResizingFile] = useState<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelRef.current?.(), []);

  const beginTrim = useCallback(
    (event: ReactPointerEvent<HTMLElement>, file: string, startDur: number, minDur: number): void => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const current = optionsRef.current;
      current.onManualStart();
      const capture = event.currentTarget;
      try {
        capture.setPointerCapture(event.pointerId);
      } catch {
        /* 某些环境不支持 pointer capture，window 监听仍能收尾 */
      }
      const drag: DragState = {
        file, startX: event.clientX, startDur, startPps: current.pps, minDur,
        capture, pointerId: event.pointerId, last: startDur, clamped: false,
      };
      dragRef.current = drag;
      setResizingFile(file);
      attachTrimListeners({ optionsRef, dragRef, cancelRef, setPreview, setResizingFile }, drag);
    },
    [],
  );
  return { preview, resizingFile, beginTrim };
}
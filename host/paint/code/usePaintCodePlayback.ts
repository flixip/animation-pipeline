// 绘画区程序化实例的动作试播：按工程 fps 把动作烘焙成关键帧轨道，再用 rAF 采样回放。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActionParams, ActionWrap, Material } from '../../../contract/types.ts';
import { actionLabelWithParams, bakeAction, resolveActionParams, sampleActionTracks } from '../../../runtime/action-wrap.ts';

export interface PaintCodePlayback {
  readonly actionId: string;
  readonly label: string;
  readonly progress: number;
  readonly dur: number;
  readonly frames: number;
}

type PropsRef = { current: Readonly<Record<string, number>> };
type SetProps = (next: Readonly<Record<string, number>>) => void;

interface PlaybackRun {
  cancel(): void;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** 把一次烘焙结果播出来：每帧按已烘焙轨道采样写回 props，播完停在末帧。 */
function startCodePlayback(
  action: ActionWrap,
  base: Readonly<Record<string, number>>,
  fps: number,
  dur: number,
  params: ActionParams,
  label: string,
  propsRef: PropsRef,
  setProps: SetProps,
  onProgress: (state: PaintCodePlayback | null) => void,
): PlaybackRun {
  const bake = bakeAction(action, base, fps, dur, params);
  const started = performance.now();
  let raf: number | null = null;
  let cancelled = false;
  const info = (progress: number): PaintCodePlayback => ({
    actionId: action.id, label, progress, dur, frames: bake.frames,
  });
  const step = (now: number): void => {
    if (cancelled) return;
    const elapsed = Math.min(dur, Math.max(0, (now - started) / 1000));
    const next = sampleActionTracks(bake.tracks, base, elapsed);
    propsRef.current = next;
    setProps(next);
    if (elapsed >= dur) {
      raf = null;
      onProgress(null);
      return;
    }
    onProgress(info(elapsed / dur));
    raf = requestAnimationFrame(step);
  };
  onProgress(info(0));
  raf = requestAnimationFrame(step);
  return {
    cancel() {
      cancelled = true;
      if (raf !== null) cancelAnimationFrame(raf);
      raf = null;
    },
  };
}

export function usePaintCodePlayback(
  material: Material | null,
  fps: number,
  propsRef: PropsRef,
  setProps: SetProps,
) {
  const [durations, setDurations] = useState<Readonly<Record<string, number>>>({});
  const [playback, setPlayback] = useState<PaintCodePlayback | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const runRef = useRef<PlaybackRun | null>(null);
  const stopRun = useCallback(() => {
    runRef.current?.cancel();
    runRef.current = null;
  }, []);
  const cancelPlayback = useCallback(() => {
    stopRun();
    setPlayback(null);
  }, [stopRun]);
  const resetDurations = useCallback(() => {
    setDurations(Object.fromEntries((material?.actions ?? []).map((action) => [action.id, action.dur])));
  }, [material]);

  useEffect(() => {
    stopRun();
    setPlayback(null);
    setNotice(null);
    resetDurations();
  }, [material, stopRun, resetDurations]);
  useEffect(() => () => stopRun(), [stopRun]);

  const trigger = useCallback((actionId: string, params?: ActionParams) => {
    if (material === null) return;
    const action = material.actions.find((item) => item.id === actionId);
    if (action === undefined) {
      setNotice(`没有找到动作「${actionId}」`);
      return;
    }
    stopRun();
    const dur = durations[actionId] ?? action.dur;
    try {
      setNotice(null);
      const resolved = resolveActionParams(action, params);
      const label = actionLabelWithParams(action, resolved);
      runRef.current = startCodePlayback(
        action, { ...propsRef.current }, fps, dur, resolved, label, propsRef, setProps, setPlayback,
      );
    } catch (error) {
      setPlayback(null);
      setNotice(errorText(error));
    }
  }, [material, durations, fps, propsRef, setProps, stopRun]);

  const setActionDur = useCallback((actionId: string, value: number) => {
    const action = material?.actions.find((item) => item.id === actionId);
    if (action === undefined || action.lockDur) return;
    if (!(value > 0) || !Number.isFinite(value)) {
      setNotice('动作时长必须是大于 0 的数');
      return;
    }
    setDurations((prev) => ({ ...prev, [actionId]: Math.round(value * 1000) / 1000 }));
  }, [material]);

  const frameCountOf = useCallback((actionId: string): number => {
    const action = material?.actions.find((item) => item.id === actionId);
    if (action === undefined) return 0;
    const dur = durations[actionId] ?? action.dur;
    return Math.max(1, Math.round(dur * fps)) + 1;
  }, [material, durations, fps]);

  return {
    durations, playback, notice, trigger, cancelPlayback, resetDurations,
    setActionDur, frameCountOf, setNotice,
  };
}
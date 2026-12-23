// 包装编辑器草稿试播：按当前草稿关键帧从头播一遍（不保存），用 seek 驱动已有预览采样。
import { useEffect, useRef, useState } from 'react';
import type { Dispatch } from 'react';
import type { Material } from '../../../contract/types.ts';
import type { ActionEditorAction, ActionEditorState } from './paint-code-action-model.ts';

export interface DraftPreview {
  readonly previewing: boolean;
  readonly toggle: () => void;
  readonly stop: () => void;
}

export function useDraftPreview(
  state: ActionEditorState,
  material: Material,
  dispatch: Dispatch<ActionEditorAction>,
): DraftPreview {
  const rafRef = useRef<number | null>(null);
  const [previewing, setPreviewing] = useState(false);
  useEffect(() => () => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
  }, []);
  const stop = (): void => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    setPreviewing(false);
  };
  const toggle = (): void => {
    if (previewing) { stop(); return; }
    const active = state.frames.length > 0 && Object.keys(state.frames[0]?.values ?? {}).some(
      (prop) => material.properties[prop]?.writable === true,
    );
    if (!active) {
      dispatch({ type: 'error', message: '没有可写连续属性，先给素材声明显式属性' });
      return;
    }
    dispatch({ type: 'error', message: null });
    const dur = state.dur;
    const started = performance.now();
    setPreviewing(true);
    dispatch({ type: 'seek', t: 0 });
    const step = (now: number): void => {
      const t = Math.min(dur, Math.max(0, (now - started) / 1000));
      dispatch({ type: 'seek', t });
      if (t >= dur) {
        rafRef.current = null;
        setPreviewing(false);
        return;
      }
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  };
  return { previewing, toggle, stop };
}
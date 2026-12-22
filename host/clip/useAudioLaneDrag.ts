// 音频行的 React 拖动状态胶水：把 beginAudioDrag 接进组件（dragView 本地 draft，松手才提交一次）。
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { CoreAudioBlock } from '../../contract/schema/audio.ts';
import type { AudioGeometry } from './audio-base.ts';
import { beginAudioDrag, type AudioDragMode, type AudioDragSession } from './audio-lane-drag.ts';

export interface AudioDragView {
  readonly id: string;
  readonly geometry: AudioGeometry;
}

export interface AudioLaneDragResult {
  readonly dragView: AudioDragView | null;
  readonly beginDrag: (event: ReactPointerEvent<HTMLElement>, block: CoreAudioBlock, mode: AudioDragMode) => void;
}

export function useAudioLaneDrag(
  pps: number,
  onSelectAudio: (id: string | null) => void,
  onCommit: (block: CoreAudioBlock, mode: AudioDragMode, geometry: AudioGeometry) => void,
  onError: (message: string | null) => void,
  beats: readonly number[] = [],
): AudioLaneDragResult {
  const [dragView, setDragView] = useState<AudioDragView | null>(null);
  const dragRef = useRef<AudioDragSession | null>(null);
  const ppsRef = useRef(pps);
  ppsRef.current = pps;
  const beatsRef = useRef(beats);
  beatsRef.current = beats;
  const refs = useRef({ onSelectAudio, onCommit, onError });
  refs.current = { onSelectAudio, onCommit, onError };

  useEffect(
    () => () => {
      dragRef.current?.cleanup();
      dragRef.current = null;
    },
    [],
  );

  const beginDrag = (event: ReactPointerEvent<HTMLElement>, block: CoreAudioBlock, mode: AudioDragMode): void => {
    if (dragRef.current !== null) return;
    const session = beginAudioDrag(event, block, mode, {
      pps: ppsRef.current,
      beats: beatsRef.current,
      onSelect: () => refs.current.onSelectAudio(block.id),
      onMove: (geometry) => setDragView({ id: block.id, geometry }),
      onCommit: (dragMode, geometry) => refs.current.onCommit(block, dragMode, geometry),
      onDone: () => {
        dragRef.current = null;
        setDragView(null);
      },
      onError: (message) => refs.current.onError(message),
    });
    if (session !== null) dragRef.current = session;
  };

  return { dragView, beginDrag };
}
// 音频属性坞的音量拖动草稿：拖动时实时预览音量，松手一次提交（避免逐帧写盘与撤销碎片）。
import { useEffect, useRef, useState } from 'react';
import type { CoreAudioBlock } from '../../../contract/schema/audio.ts';
import type { AudioPatch, AudioScope } from '../../clip/audio-base.ts';

export interface VolumeDraftController {
  readonly volume: number;
  readonly startVolume: () => void;
  readonly changeVolume: (next: number) => void;
  readonly finishVolume: () => void;
}

export function useAudioVolumeDraft(
  scope: AudioScope,
  block: CoreAudioBlock,
  previewPatch: (patch: AudioPatch) => boolean,
  commitPatch: (patch: AudioPatch, note: string) => boolean,
  cancelPreview: () => void,
): VolumeDraftController {
  const [volumeDraft, setVolumeDraft] = useState<number | null>(null);
  const volumeDraftRef = useRef<number | null>(null);
  const volumeBaseRef = useRef<number | null>(null);

  useEffect(() => {
    volumeBaseRef.current = null;
    volumeDraftRef.current = null;
    setVolumeDraft(null);
  }, [block.id, scope]);

  const startVolume = (): void => {
    if (volumeBaseRef.current !== null) return;
    const base = block.volume ?? 1;
    volumeBaseRef.current = base;
    volumeDraftRef.current = base;
    setVolumeDraft(base);
  };

  const changeVolume = (next: number): void => {
    if (volumeBaseRef.current === null) volumeBaseRef.current = block.volume ?? 1;
    const clamped = Math.min(1, Math.max(0, next));
    volumeDraftRef.current = clamped;
    setVolumeDraft(clamped);
    previewPatch({ volume: clamped });
  };

  const finishVolume = (): void => {
    const base = volumeBaseRef.current;
    const draft = volumeDraftRef.current;
    if (base === null || draft === null) return;
    volumeBaseRef.current = null;
    volumeDraftRef.current = null;
    setVolumeDraft(null);
    if (Math.abs(draft - base) < 1e-4) {
      cancelPreview();
      return;
    }
    commitPatch({ volume: draft }, '调整音频音量');
  };

  return { volume: volumeDraft ?? block.volume ?? 1, startVolume, changeVolume, finishVolume };
}
// 剪辑区音频选中态：选中音频块与实例 / 镜头 / 拍点互斥；撤销 / 外部重读把块删掉时自动清选中。
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CoreAudioBlock } from '../../contract/schema/audio.ts';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import type { AudioScope, AudioSelection } from './audio-base.ts';
import { clipAudioOf, mainAudioOf } from './audio-read.ts';

export interface ClipAudioSelectionModel {
  readonly selectedAudio: AudioSelection | null;
  readonly selectedAudioBlock: CoreAudioBlock | null;
  readonly selectAudio: (scope: AudioScope, id: string | null) => void;
  readonly clearAudio: () => void;
}

export function useClipAudioSelection(
  shownProject: Project,
  shownClip: ClipCore | null,
  clearOthers: () => void,
): ClipAudioSelectionModel {
  const [selectedAudio, setSelectedAudio] = useState<AudioSelection | null>(null);
  const selectedAudioBlock = useMemo(() => {
    if (selectedAudio === null) return null;
    if (selectedAudio.scope === 'main') {
      return mainAudioOf(shownProject).find((block) => block.id === selectedAudio.id) ?? null;
    }
    return clipAudioOf(shownClip).find((block) => block.id === selectedAudio.id) ?? null;
  }, [selectedAudio, shownProject, shownClip]);
  useEffect(() => {
    if (selectedAudio === null) return;
    if (selectedAudioBlock === null) setSelectedAudio(null);
  }, [selectedAudio, selectedAudioBlock]);
  const clearAudio = useCallback((): void => setSelectedAudio(null), []);
  const selectAudio = useCallback(
    (scope: AudioScope, id: string | null): void => {
      if (id === null) {
        setSelectedAudio(null);
        return;
      }
      setSelectedAudio({ scope, id });
      clearOthers();
    },
    [clearOthers],
  );
  return { selectedAudio, selectedAudioBlock, selectAudio, clearAudio };
}
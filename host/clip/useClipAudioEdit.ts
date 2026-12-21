// 剪辑区音频块的增删动作：主轴加主轨空占位（写 project）、片段内轴加子轨空占位（session 提交）；
// 删除选中音频并按 Delete 快捷键的优先级拦截（有选中音频先删音频，否则交给原 deleteSelection）。
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import type { AudioScope, AudioSelection } from './audio-base.ts';
import { addClipAudio, addMainAudio, removeClipAudio, removeMainAudio } from './audio-edit.ts';
import { clipAudioOf, mainAudioOf } from './audio-read.ts';
import { messageOf } from './clip-ops.ts';
import type { ClipSession } from './useClip.ts';

export interface ClipAudioEditArgs {
  readonly axis: 'main' | 'clip';
  readonly t: number;
  readonly filmT: number;
  readonly hasClips: boolean;
  readonly shownProject: Project;
  readonly shownClip: ClipCore | null;
  readonly selectedAudio: AudioSelection | null;
  readonly previewProject: (next: Project) => void;
  readonly saveProject: (next: Project) => Promise<unknown>;
  readonly commitClip: (next: ClipCore, note: string) => void;
  readonly session: ClipSession;
  readonly selectAudio: (scope: AudioScope, id: string | null) => void;
  readonly clearAudio: () => void;
  readonly setProblem: (message: string | null) => void;
  readonly deleteSelection: () => void;
}

export interface ClipAudioEditModel {
  readonly addAudio: () => void;
  readonly removeSelectedAudio: () => void;
  readonly deleteSelectionAny: () => void;
}

export function useClipAudioEdit(args: ClipAudioEditArgs): ClipAudioEditModel {
  const { axis, t, filmT, hasClips, shownProject, shownClip, selectedAudio, previewProject, saveProject } = args;
  const { commitClip, session, selectAudio, clearAudio, setProblem, deleteSelection } = args;
  const addAudio = (): void => {
    try {
      if (axis === 'main') {
        if (!hasClips) return;
        const next = addMainAudio(shownProject, Math.max(0, filmT));
        const added = mainAudioOf(next)[mainAudioOf(next).length - 1];
        previewProject(next);
        if (added !== undefined) selectAudio('main', added.id);
        setProblem(null);
        void saveProject(next).catch((error: unknown) => {
          setProblem(`加入主轨音频失败：${messageOf(error)}`);
        });
        return;
      }
      if (shownClip === null) return;
      const next = addClipAudio(shownClip, Math.max(0, t));
      const added = clipAudioOf(next)[clipAudioOf(next).length - 1];
      session.commit(next, '加入子轨音频');
      if (added !== undefined) selectAudio('clip', added.id);
      setProblem(null);
    } catch (error) {
      setProblem(`加入音频失败：${messageOf(error)}`);
    }
  };
  const removeSelectedAudio = (): void => {
    if (selectedAudio === null) return;
    try {
      if (selectedAudio.scope === 'main') {
        const next = removeMainAudio(shownProject, selectedAudio.id);
        clearAudio();
        previewProject(next);
        setProblem(null);
        void saveProject(next).catch((error: unknown) => {
          setProblem(`删主轨音频失败：${messageOf(error)}`);
        });
        return;
      }
      if (shownClip === null) {
        clearAudio();
        return;
      }
      const next = removeClipAudio(shownClip, selectedAudio.id);
      commitClip(next, `删子轨音频 ${selectedAudio.id}`);
      clearAudio();
      setProblem(null);
    } catch (error) {
      setProblem(`删音频失败：${messageOf(error)}`);
    }
  };
  const deleteSelectionAny = (): void => {
    if (selectedAudio !== null) {
      removeSelectedAudio();
      return;
    }
    deleteSelection();
  };
  return { addAudio, removeSelectedAudio, deleteSelectionAny };
}
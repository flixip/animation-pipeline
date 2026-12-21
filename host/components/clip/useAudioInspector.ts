// 音频属性坞的状态与回调：通知提示、文件选择器开关、预览/提交、音量草稿、路径导入。
import { useEffect, useState } from 'react';
import type { Project } from '../../../contract/schema/project.ts';
import type { AudioPatch } from '../../clip/audio-base.ts';
import { MIN_DUR, messageOf } from '../../clip/clip-ops.ts';
import {
  commitAudioPatch,
  importAudioForBlock,
  previewAudioPatch,
  type AudioEditContext,
  type AudioInspectorProps,
} from './audio-inspector-actions.ts';
import { useAudioVolumeDraft, type VolumeDraftController } from './useAudioVolumeDraft.ts';

export interface AudioInspectorController extends VolumeDraftController {
  readonly notice: { readonly kind: 'error' | 'info'; readonly text: string } | null;
  readonly pickerOpen: boolean;
  readonly setPickerOpen: (open: boolean) => void;
  readonly placeholder: boolean;
  readonly offsetMax: number | undefined;
  readonly end: number;
  readonly cancelPreview: () => void;
  readonly previewPatch: (patch: AudioPatch) => boolean;
  readonly commitPatch: (patch: AudioPatch, note: string) => boolean;
  readonly pick: (src: string, sourceDur: number) => void;
}

export function useAudioInspector(props: AudioInspectorProps): AudioInspectorController {
  const { scope, block, project, clip, onPreviewClip, onCommitClip, onPreviewProject, onSaveProject } = props;
  const [notice, setNotice] = useState<AudioInspectorController['notice']>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const fail = (error: unknown): void => setNotice({ kind: 'error', text: messageOf(error) });
  const cancelPreview = (): void => {
    if (scope === 'main') onPreviewProject(null);
    else onPreviewClip(null);
  };
  const ctx: AudioEditContext = { scope, block, project, clip, onPreviewClip, onCommitClip, onPreviewProject };
  useEffect(() => {
    setNotice(null);
    setPickerOpen(false);
  }, [block.id, scope]);
  const previewPatch = (patch: AudioPatch): boolean => {
    try {
      previewAudioPatch(ctx, patch);
      setNotice(null);
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  };
  const saveMainProject = (next: Project): void => {
    onPreviewProject(next);
    void onSaveProject(next).catch(fail);
  };
  const commitPatch = (patch: AudioPatch, note: string): boolean => {
    try {
      const next = commitAudioPatch(ctx, patch, note);
      if (next !== null) saveMainProject(next);
      setNotice(null);
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  };
  const volumeCtl = useAudioVolumeDraft(scope, block, previewPatch, commitPatch, cancelPreview);
  const placeholder = block.src === '';
  const pick = (src: string, sourceDur: number): void => {
    try {
      const next = importAudioForBlock(ctx, src, sourceDur);
      if (next !== null) saveMainProject(next);
      setNotice({ kind: 'info', text: placeholder ? '已导入音频，占位已扩到源时长' : '已替换音频路径' });
    } catch (error) {
      fail(error);
    }
  };
  const offsetMax =
    block.sourceDur === undefined ? undefined : Math.max(0, Math.round((block.sourceDur - MIN_DUR) * 1000) / 1000);
  return {
    notice,
    pickerOpen,
    setPickerOpen,
    placeholder,
    offsetMax,
    end: block.at + block.dur,
    cancelPreview,
    previewPatch,
    commitPatch,
    pick,
    ...volumeCtl,
  };
}
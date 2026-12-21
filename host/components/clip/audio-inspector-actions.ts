// 音频属性坞的纯提交动作：把 scope=main / clip 两条写盘链收在一处，不碰 React 状态。
import type { CoreAudioBlock } from '../../../contract/schema/audio.ts';
import type { ClipCore } from '../../../contract/schema/clip-core.ts';
import type { Project } from '../../../contract/schema/project.ts';
import type { WriterTarget } from '../../store/dispatch.ts';
import type { AudioPatch, AudioScope } from '../../clip/audio-base.ts';
import { AudioEditError } from '../../clip/audio-base.ts';
import { patchClipAudio, patchMainAudio } from '../../clip/audio-edit.ts';
import { importClipAudioSource, importMainAudioSource } from '../../clip/audio-import.ts';

export interface AudioEditContext {
  readonly scope: AudioScope;
  readonly block: CoreAudioBlock;
  readonly project: Project;
  readonly clip: ClipCore | null;
  readonly onPreviewClip: (next: ClipCore | null) => void;
  readonly onCommitClip: (next: ClipCore, note: string) => void;
  readonly onPreviewProject: (next: Project | null) => void;
}

export interface AudioInspectorProps extends AudioEditContext {
  readonly target: WriterTarget | null;
  readonly onSaveProject: (next: Project) => Promise<string>;
  readonly onRemove: () => void;
  readonly onCollapse?: () => void;
}

function requireClip(ctx: AudioEditContext): ClipCore {
  if (ctx.clip === null) throw new AudioEditError('当前不在片段内：子轨音频需要打开片段');
  return ctx.clip;
}

/** 预览一批字段（输入框实时预览 / 音量拖动）；非法参数由纯编辑函数抛 AudioEditError。 */
export function previewAudioPatch(ctx: AudioEditContext, patch: AudioPatch): void {
  if (ctx.scope === 'main') {
    ctx.onPreviewProject(patchMainAudio(ctx.project, ctx.block.id, patch));
    return;
  }
  ctx.onPreviewClip(patchClipAudio(requireClip(ctx), ctx.block.id, patch));
}

/** 提交一批字段；主轨返回待保存的新 project，子轨已提交并返回 null。 */
export function commitAudioPatch(ctx: AudioEditContext, patch: AudioPatch, note: string): Project | null {
  if (ctx.scope === 'main') return patchMainAudio(ctx.project, ctx.block.id, patch);
  ctx.onCommitClip(patchClipAudio(requireClip(ctx), ctx.block.id, patch), note);
  return null;
}

/** 导入 / 替换音频路径；主轨返回待保存的新 project，子轨已提交并返回 null。 */
export function importAudioForBlock(ctx: AudioEditContext, src: string, sourceDur: number): Project | null {
  if (ctx.scope === 'main') return importMainAudioSource(ctx.project, ctx.block.id, src, sourceDur);
  const note = ctx.block.src === '' ? '导入音频' : '替换音频';
  ctx.onCommitClip(importClipAudioSource(requireClip(ctx), ctx.block.id, src, sourceDur), note);
  return null;
}
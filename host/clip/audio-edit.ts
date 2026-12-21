// 音频块增删改：主轨挂 project.mainAudio（全片全局秒），子轨挂 clip.audio（clip 内绝对秒）。
import type { CoreAudioBlock } from '../../contract/schema/audio.ts';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import type { AudioPatch, ClipAudioPatchOptions } from './audio-base.ts';
import {
  AudioEditError,
  assertValid,
  cleanBlock,
  newAudioBlock,
  nextAudioId,
  withClipAudio,
  withProjectAudio,
} from './audio-base.ts';
import { clipAudioOf, findAudioBlock, mainAudioOf } from './audio-read.ts';
import { roundT } from './clip-ops.ts';
import { clamp } from './clip-scale.ts';

/** 主轨加入 2s 空占位；at 是全片全局秒。 */
export function addMainAudio(project: Project, at: number, overrides: Partial<Omit<CoreAudioBlock, 'id' | 'at'>> = {}): Project {
  const blocks = mainAudioOf(project);
  const block = newAudioBlock(nextAudioId(blocks), at, overrides);
  return withProjectAudio(project, [...blocks, block]);
}

/** 子轨加入 2s 空占位；at 是 clip 内绝对秒；块超出片段末尾时自动延长 clip.duration。 */
export function addClipAudio(clip: ClipCore, at: number, overrides: Partial<Omit<CoreAudioBlock, 'id' | 'at'>> = {}): ClipCore {
  const blocks = clipAudioOf(clip);
  const block = newAudioBlock(nextAudioId(blocks), at, overrides);
  const duration = roundT(Math.max(clip.duration, block.at + block.dur));
  return { ...withClipAudio(clip, [...blocks, block]), duration };
}

function applyAudioPatch(block: CoreAudioBlock, patch: AudioPatch): CoreAudioBlock {
  const next: CoreAudioBlock = { ...block };
  if (patch.src !== undefined) next.src = patch.src;
  if (patch.at !== undefined) next.at = roundT(patch.at);
  if (patch.dur !== undefined) next.dur = roundT(patch.dur);
  if (patch.srcOffset !== undefined) next.srcOffset = roundT(patch.srcOffset);
  if (patch.sourceDur !== undefined) next.sourceDur = roundT(patch.sourceDur);
  if (patch.volume !== undefined) next.volume = Math.round(clamp(patch.volume, 0, 1) * 1000) / 1000;
  if (patch.muted !== undefined) next.muted = patch.muted;
  return assertValid(cleanBlock(next));
}

export function patchMainAudio(project: Project, id: string, patch: AudioPatch): Project {
  const blocks = mainAudioOf(project);
  const found = findAudioBlock(blocks, id);
  if (found === null) throw new AudioEditError(`找不到主轨音频块「${id}」`);
  const nextBlock = applyAudioPatch(found.block, patch);
  return withProjectAudio(
    project,
    blocks.map((block, i) => (i === found.index ? nextBlock : block)),
  );
}

export function patchClipAudio(
  clip: ClipCore,
  id: string,
  patch: AudioPatch,
  options: ClipAudioPatchOptions = {},
): ClipCore {
  const blocks = clipAudioOf(clip);
  const found = findAudioBlock(blocks, id);
  if (found === null) throw new AudioEditError(`找不到子轨音频块「${id}」`);
  const nextBlock = applyAudioPatch(found.block, patch);
  const end = roundT(nextBlock.at + nextBlock.dur);
  if (options.autoExtend !== false) {
    const nextClip = withClipAudio(clip, blocks.map((block, i) => (i === found.index ? nextBlock : block)));
    return { ...nextClip, duration: roundT(Math.max(clip.duration, end)) };
  }
  if (end > clip.duration + 1e-9) {
    throw new AudioEditError(`音频块结束于 ${end}s，超出片段时长 ${clip.duration}s`);
  }
  return withClipAudio(clip, blocks.map((block, i) => (i === found.index ? nextBlock : block)));
}

export function removeMainAudio(project: Project, id: string): Project {
  const blocks = mainAudioOf(project);
  if (findAudioBlock(blocks, id) === null) throw new AudioEditError(`找不到主轨音频块「${id}」`);
  return withProjectAudio(project, blocks.filter((block) => block.id !== id));
}

export function removeClipAudio(clip: ClipCore, id: string): ClipCore {
  const blocks = clipAudioOf(clip);
  if (findAudioBlock(blocks, id) === null) throw new AudioEditError(`找不到子轨音频块「${id}」`);
  return withClipAudio(clip, blocks.filter((block) => block.id !== id));
}
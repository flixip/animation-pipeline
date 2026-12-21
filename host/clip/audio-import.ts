// 音频路径导入 / 替换：首次导入把空占位扩到源时长；替换保留裁切并夹紧 srcOffset。
import type { CoreAudioBlock } from '../../contract/schema/audio.ts';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import { AudioEditError, assertValid, cleanBlock, withClipAudio, withProjectAudio } from './audio-base.ts';
import { clipAudioOf, findAudioBlock, mainAudioOf } from './audio-read.ts';
import { MIN_DUR } from '../app/core-edit.ts';
import { roundT } from './clip-ops.ts';
import { clamp } from './clip-scale.ts';

/**
 * 导入 / 替换音频路径：返回更新后的块（不改外层容器）。
 * - 空占位首次导入：srcOffset 归零，时长扩到源音频总时长；
 * - 替换已有路径：保留现有 dur，srcOffset 夹到合法范围。
 */
export function applyImportedSource(block: CoreAudioBlock, src: string, sourceDur: number): CoreAudioBlock {
  if (src === '') throw new AudioEditError('音频路径不能为空：导入必须给真实音频文件');
  if (!Number.isFinite(sourceDur) || sourceDur <= 0) throw new AudioEditError('读不到有效音频时长，无法导入这个文件');
  const source = roundT(sourceDur);
  if (source < MIN_DUR - 1e-9) throw new AudioEditError(`音频太短（${sourceDur}s），至少需要 ${MIN_DUR}s`);
  const wasEmpty = block.src === '';
  const srcOffset = wasEmpty
    ? 0
    : clamp(roundT(block.srcOffset ?? 0), 0, Math.max(0, roundT(source - MIN_DUR)));
  const dur = wasEmpty ? source : block.dur;
  const next: CoreAudioBlock = { ...block, src, sourceDur: source, dur: roundT(dur), srcOffset };
  return assertValid(cleanBlock(next));
}

export function importMainAudioSource(project: Project, id: string, src: string, sourceDur: number): Project {
  const blocks = mainAudioOf(project);
  const found = findAudioBlock(blocks, id);
  if (found === null) throw new AudioEditError(`找不到主轨音频块「${id}」`);
  const nextBlock = applyImportedSource(found.block, src, sourceDur);
  return withProjectAudio(
    project,
    blocks.map((block, i) => (i === found.index ? nextBlock : block)),
  );
}

export function importClipAudioSource(clip: ClipCore, id: string, src: string, sourceDur: number): ClipCore {
  const blocks = clipAudioOf(clip);
  const found = findAudioBlock(blocks, id);
  if (found === null) throw new AudioEditError(`找不到子轨音频块「${id}」`);
  const nextBlock = applyImportedSource(found.block, src, sourceDur);
  const nextClip = withClipAudio(clip, blocks.map((block, i) => (i === found.index ? nextBlock : block)));
  return { ...nextClip, duration: roundT(Math.max(clip.duration, nextBlock.at + nextBlock.dur)) };
}
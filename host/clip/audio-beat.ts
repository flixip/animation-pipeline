// 音频与拍点：拖动吸附 / 一键把音频起点对到最近拍点（纯函数）。
// 对齐只改音频块 at（起点），不改 dur / srcOffset / 音量；不改 clip.duration（除非块尾被推过片尾，沿用 patch 语义）。
import type { CoreAudioBlock } from '../../contract/schema/audio.ts';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import { nearestBeat, snapTimeToBeat } from '../../runtime/beat.ts';
import { withClipAudio, withProjectAudio } from './audio-base.ts';
import { clipAudioOf, mainAudioOf } from './audio-read.ts';
import { roundT } from './clip-ops.ts';

/** 音频拖动吸附拍点的像素半径（与存在块 / 关键帧的 6px 一致）。 */
export const AUDIO_SNAP_PX = 6;
/** 一键音频对拍默认只收编最近拍点在 0.5s 内的音频块，避免把离拍点很远的块硬拽过去。 */
export const AUDIO_ALIGN_TOLERANCE = 0.5;

export interface AudioAlignOptions {
  /** 只处理这些 id；缺省 = 该范围全部音频块。 */
  readonly ids?: readonly string[];
  /** 距最近拍点不超过这个秒数才对齐；缺省 AUDIO_ALIGN_TOLERANCE。 */
  readonly tolerance?: number;
}

export interface AudioAlignResult {
  readonly blocks: CoreAudioBlock[];
  readonly moved: number;
  readonly changed: boolean;
}

/** 拖动时把音频起点吸到 6px 内最近拍点；不在范围内返回 null。 */
export function snapAudioStart(
  at: number,
  beats: readonly number[],
  pps: number,
  snapPx: number = AUDIO_SNAP_PX,
): number | null {
  if (beats.length === 0 || !(pps > 0)) return null;
  return snapTimeToBeat(at, beats, snapPx / pps);
}

/** 把所有（或 ids 指定的）音频块起点对齐到最近拍点；返回新数组与移动块数。 */
export function alignAudioStarts(
  blocks: readonly CoreAudioBlock[],
  beats: readonly number[],
  options: AudioAlignOptions = {},
): AudioAlignResult {
  if (beats.length === 0 || blocks.length === 0) return { blocks: [...blocks], moved: 0, changed: false };
  const tolerance = options.tolerance ?? AUDIO_ALIGN_TOLERANCE;
  const wanted = options.ids === undefined ? null : new Set(options.ids);
  let moved = 0;
  const next = blocks.map((block) => {
    if (wanted !== null && !wanted.has(block.id)) return block;
    const near = nearestBeat(block.at, beats);
    if (near === null || Math.abs(near.delta) > tolerance + 1e-9) return block;
    const at = roundT(near.beat);
    if (Math.abs(at - block.at) <= 1e-6) return block;
    moved += 1;
    return { ...block, at };
  });
  return moved === 0 ? { blocks: [...blocks], moved: 0, changed: false } : { blocks: next, moved, changed: true };
}

/** 主轨一键对拍：全局秒对齐 project.beats，不动其他字段。 */
export function alignMainAudioToBeats(
  project: Project,
  beats: readonly number[],
  options: AudioAlignOptions = {},
): { readonly project: Project; readonly moved: number; readonly changed: boolean } {
  const result = alignAudioStarts(mainAudioOf(project), beats, options);
  if (!result.changed) return { project, moved: 0, changed: false };
  return { project: withProjectAudio(project, result.blocks), moved: result.moved, changed: true };
}

/** 子轨一键对拍：clip 内局部拍点对齐 clip.audio；块尾被推过片尾时延长 clip.duration。 */
export function alignClipAudioToBeats(
  clip: ClipCore,
  beats: readonly number[],
  options: AudioAlignOptions = {},
): { readonly clip: ClipCore; readonly moved: number; readonly changed: boolean } {
  const result = alignAudioStarts(clipAudioOf(clip), beats, options);
  if (!result.changed) return { clip, moved: 0, changed: false };
  const maxEnd = result.blocks.reduce((max, block) => Math.max(max, block.at + block.dur), 0);
  const nextClip = withClipAudio(clip, result.blocks);
  return {
    clip: { ...nextClip, duration: roundT(Math.max(clip.duration, maxEnd)) },
    moved: result.moved,
    changed: true,
  };
}
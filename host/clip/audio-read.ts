// 音频块的只读查询 / 几何换算：不修改任何状态，不碰 DOM / 文件。
import type { CoreAudioBlock } from '../../contract/schema/audio.ts';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import type { AudioGeometry, AudioPatch } from './audio-base.ts';
import { roundT } from './clip-ops.ts';

export function mainAudioOf(project: Project): readonly CoreAudioBlock[] {
  return project.mainAudio ?? [];
}

export function clipAudioOf(clip: ClipCore | null): readonly CoreAudioBlock[] {
  return clip?.audio ?? [];
}

export function findAudioBlock(
  blocks: readonly CoreAudioBlock[],
  id: string,
): { index: number; block: CoreAudioBlock } | null {
  const index = blocks.findIndex((block) => block.id === id);
  return index < 0 ? null : { index, block: blocks[index]! };
}

export function maxAudioEnd(blocks: readonly CoreAudioBlock[]): number {
  return blocks.reduce((max, block) => Math.max(max, block.at + block.dur), 0);
}

export function mainAudioEnd(project: Project): number {
  return roundT(maxAudioEnd(mainAudioOf(project)));
}

export function clipAudioEnd(clip: ClipCore | null): number {
  return roundT(maxAudioEnd(clipAudioOf(clip)));
}

export function audioGeometryOf(block: CoreAudioBlock): AudioGeometry {
  return { at: block.at, dur: block.dur, srcOffset: block.srcOffset ?? 0 };
}

export function geometryPatch(geometry: AudioGeometry): AudioPatch {
  return { at: geometry.at, dur: geometry.dur, srcOffset: geometry.srcOffset };
}
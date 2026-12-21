// 音频块的基础类型 / 校验 / 构造（内部实现层；对外统一从 audio-ops.ts 取）。
// 约定：新加一块永远是 2s 空占位（src:''），等右侧属性坞走文件树导入真实路径。
import { CoreAudioBlockSchema, type CoreAudioBlock } from '../../contract/schema/audio.ts';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import { MIN_DUR } from '../app/core-edit.ts';
import { roundT } from './clip-ops.ts';

/** 空音频占位的默认时长（秒）。 */
export const AUDIO_PLACEHOLDER_DUR = 2;

export type AudioScope = 'main' | 'clip';

export interface AudioSelection {
  readonly scope: AudioScope;
  readonly id: string;
}

/** 属性坞 / CLIPLAB 的音频字段补丁；只写传进来的键。 */
export interface AudioPatch {
  readonly src?: string;
  readonly at?: number;
  readonly dur?: number;
  readonly srcOffset?: number;
  readonly volume?: number;
  readonly muted?: boolean;
  readonly sourceDur?: number;
}

export interface AudioGeometry {
  readonly at: number;
  readonly dur: number;
  readonly srcOffset: number;
}

export interface ClipAudioPatchOptions {
  /** 默认 true：参数把音频块推到 clip 末尾之外时自动延长片段时长。 */
  readonly autoExtend?: boolean;
}

export class AudioEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AudioEditError';
  }
}

export function assertValid(block: CoreAudioBlock): CoreAudioBlock {
  const parsed = CoreAudioBlockSchema.safeParse(block);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const at = first !== undefined && first.path.length > 0 ? `${first.path.join('.')} ` : '';
    throw new AudioEditError(`音频参数不合法：${at}${first?.message ?? '未知错误'}`);
  }
  if (parsed.data.dur < MIN_DUR - 1e-9) {
    throw new AudioEditError(`音频时长至少 ${MIN_DUR}s（当前 ${parsed.data.dur}s）`);
  }
  if (parsed.data.src !== '' && parsed.data.sourceDur !== undefined) {
    const offset = parsed.data.srcOffset ?? 0;
    if (offset + MIN_DUR > parsed.data.sourceDur + 1e-9) {
      throw new AudioEditError(
        `源内偏移 ${offset}s 太靠后：源时长 ${parsed.data.sourceDur}s，至少还要留 ${MIN_DUR}s`,
      );
    }
  }
  return parsed.data;
}

export function cleanBlock(block: CoreAudioBlock): CoreAudioBlock {
  const next: CoreAudioBlock = { ...block };
  if ((next.volume ?? 1) >= 1 - 1e-9) delete next.volume;
  if (next.muted === false) delete next.muted;
  if (next.src === '') {
    delete next.sourceDur;
    delete next.srcOffset;
  } else if ((next.srcOffset ?? 0) <= 0) {
    delete next.srcOffset;
  }
  return next;
}

export function nextAudioId(existing: readonly CoreAudioBlock[]): string {
  const used = new Set(existing.map((block) => block.id));
  if (!used.has('audio')) return 'audio';
  let n = 2;
  while (used.has(`audio-${n}`)) n += 1;
  return `audio-${n}`;
}

/** 构造一个新的 2s 空占位音频块（或带 overrides 的块）。 */
export function newAudioBlock(
  id: string,
  at: number,
  overrides: Partial<Omit<CoreAudioBlock, 'id' | 'at'>> = {},
): CoreAudioBlock {
  const base: CoreAudioBlock = {
    id,
    src: '',
    at: roundT(Math.max(0, at)),
    dur: AUDIO_PLACEHOLDER_DUR,
    ...overrides,
  };
  return assertValid(cleanBlock(base));
}

export function withProjectAudio(project: Project, blocks: readonly CoreAudioBlock[]): Project {
  if (blocks.length === 0) {
    const { mainAudio: _drop, ...rest } = project;
    return rest;
  }
  return { ...project, mainAudio: [...blocks] };
}

export function withClipAudio(clip: ClipCore, blocks: readonly CoreAudioBlock[]): ClipCore {
  if (blocks.length === 0) {
    const { audio: _drop, ...rest } = clip;
    return rest;
  }
  return { ...clip, audio: [...blocks] };
}
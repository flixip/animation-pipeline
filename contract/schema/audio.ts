// 音频块契约：主轨音频挂 project.mainAudio（时间用全片全局秒），子轨音频挂 clip.audio（时间用 clip 内秒）。
// 两类音频都与视觉 ClipInstance 分开存：不进画布、图层、姿态、关键帧、转场/morph 求值。
// `src === ''` 是「未导入」的 2s 空占位；非空必须是工程内相对路径且为受支持的音频扩展名。
import { z } from 'zod';
import { DurationSchema, IdSchema, RelPathSchema, SecsSchema } from './primitives.ts';

/** 工程内受支持的音频扩展名（与 writer/asset.mjs、tools/export-assets.mjs 的白名单保持一致）。 */
export const AUDIO_EXTENSIONS = ['.wav', '.mp3', '.ogg', '.m4a', '.aac', '.flac', '.webm', '.opus'] as const;

const AUDIO_EXT_RE = /\.(wav|mp3|ogg|m4a|aac|flac|webm|opus)$/i;

/** 空串（未导入占位）或安全相对路径 + 受支持扩展名。 */
export const AudioSrcSchema = z
  .union([z.literal(''), RelPathSchema])
  .refine(
    (src) => src === '' || AUDIO_EXT_RE.test(src),
    `音频路径必须是受支持的音频文件（${AUDIO_EXTENSIONS.join(' / ')}）`,
  );

export const CoreAudioBlockSchema = z
  .object({
    id: IdSchema,
    /** 工程内相对路径；'' = 空占位（未导入，不参与播放/导出）。 */
    src: AudioSrcSchema,
    /** 主轨：全片全局秒；子轨：clip 内绝对秒。 */
    at: SecsSchema,
    /** 时间轴上占用的时长（秒）。 */
    dur: DurationSchema,
    /** 从源音频第几秒开始播放（非破坏左裁切）；缺省 0。 */
    srcOffset: SecsSchema.optional(),
    /** 音量 0..1；缺省 1。 */
    volume: z.number().finite().min(0, '音量需在 0..1').max(1, '音量需在 0..1').optional(),
    /** 静音开关；缺省 false。 */
    muted: z.boolean().optional(),
    /** 导入时探测到的源音频总时长（秒）；空占位不写。 */
    sourceDur: z.number().finite().positive('源时长必须大于 0').optional(),
  })
  .strict()
  .superRefine((block, ctx) => {
    const offset = block.srcOffset ?? 0;
    if (block.sourceDur !== undefined && offset >= block.sourceDur - 1e-9) {
      ctx.addIssue({
        code: 'custom',
        path: ['srcOffset'],
        message: `源内偏移 ${offset}s 必须小于源时长 ${block.sourceDur}s`,
      });
    }
  });
export type CoreAudioBlock = z.infer<typeof CoreAudioBlockSchema>;

/** 子轨音频块在片段内的结构校验问题（重复 id / 超出片段时长）。 */
export interface AudioSchemaIssue {
  readonly index: number;
  readonly field: 'id' | 'dur';
  readonly message: string;
}

export function clipAudioIssues(blocks: readonly CoreAudioBlock[], duration: number): AudioSchemaIssue[] {
  const issues: AudioSchemaIssue[] = [];
  const seen = new Map<string, number>();
  blocks.forEach((block, i) => {
    const first = seen.get(block.id);
    if (first !== undefined) {
      issues.push({ index: i, field: 'id', message: `音频 id "${block.id}" 重复：与 audio[${first}] 相同` });
    } else {
      seen.set(block.id, i);
    }
    const end = block.at + block.dur;
    if (end > duration + 1e-9) {
      issues.push({ index: i, field: 'dur', message: `音频 "${block.id}" 结束于 ${end}s，超出片段时长 ${duration}s` });
    }
  });
  return issues;
}

/** 缩短片段时长前查子轨音频是否越界；返回第一块越界的 id 与其结束时刻。 */
export function clipAudioOverflow(
  duration: number,
  blocks: readonly CoreAudioBlock[] | undefined,
): { readonly id: string; readonly end: number } | null {
  for (const block of blocks ?? []) {
    const end = block.at + block.dur;
    if (end > duration + 1e-9) return { id: block.id, end };
  }
  return null;
}
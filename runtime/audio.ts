// 音频调度纯函数：按当前轴时刻算出应该发声的音频声音（主轨 + 子轨），不碰 DOM / 文件。
// 编辑区试听与导出播放器共用同一口径：主轨用全片全局秒，子轨用所在片段的片段内秒。
import type { CoreAudioBlock } from '../contract/schema/audio.ts';
import type { ClipCore } from '../contract/schema/clip-core.ts';
import type { Project } from '../contract/schema/project.ts';

export interface AudioVoice {
  /** 在同一时刻区分不同音频块（主轨 / 子轨 + 块 id）。 */
  readonly key: string;
  readonly src: string;
  /** 当前应播放到源音频的哪一秒（含 srcOffset）。 */
  readonly sourceTime: number;
  readonly volume: number;
  readonly muted: boolean;
}

const EPS = 1e-9;

function blockVoices(
  blocks: readonly CoreAudioBlock[] | undefined,
  localT: number,
  keyPrefix: string,
): AudioVoice[] {
  const out: AudioVoice[] = [];
  for (const block of blocks ?? []) {
    if (block.src === '') continue;
    if (localT < block.at - EPS || localT >= block.at + block.dur - EPS) continue;
    out.push({
      key: `${keyPrefix}${block.id}`,
      src: block.src,
      sourceTime: (block.srcOffset ?? 0) + Math.max(0, localT - block.at),
      volume: block.volume ?? 1,
      muted: block.muted === true,
    });
  }
  return out;
}

/** 片段内轴 / 单页试听：只算该片段的子轨音频（clip 内秒）。 */
export function voicesAtClip(clip: ClipCore | null, localT: number): AudioVoice[] {
  if (clip === null) return [];
  return blockVoices(clip.audio, localT, 'clip:');
}

/**
 * 片段内轴试听：该片段子轨 + 主轨 BGM（按片段在成片里的起点 clipStart 换成全片秒）。
 * 主轨 key 与 voicesAtFilm 一致（main: + 块 id），这样主轴 / 子轴切换时主轨元素能复用。
 */
export function voicesAtClipPreview(
  project: Project,
  clip: ClipCore | null,
  clipStart: number,
  localT: number,
): AudioVoice[] {
  const voices = blockVoices(project.mainAudio, clipStart + localT, 'main:');
  if (clip !== null) {
    for (const voice of blockVoices(clip.audio, localT, 'clip:')) voices.push(voice);
  }
  return voices;
}

/** 主轴承片：主轨全局音频 + 每段子轨音频，统一换成全片秒调度。 */
export function voicesAtFilm(project: Project, clips: readonly ClipCore[], filmT: number): AudioVoice[] {
  const voices: AudioVoice[] = [];
  // 主轨 key 用 `main:` 前缀，避免和子轨 key 撞车。
  for (const voice of blockVoices(project.mainAudio, filmT, 'main:')) voices.push(voice);
  let cursor = 0;
  for (const clip of clips) {
    const localT = filmT - cursor;
    if (clip.audio !== undefined && localT >= -EPS && localT <= clip.duration + EPS) {
      for (const voice of blockVoices(clip.audio, localT, `clip:${clip.id}:`)) voices.push(voice);
    }
    cursor += clip.duration;
  }
  return voices;
}
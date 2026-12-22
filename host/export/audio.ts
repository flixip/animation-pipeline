// 导出单 HTML 的视频播放器音频调度：内嵌 data URL + 与播放时钟同步的主轨 / 子轨混音。
// 不引框架、不发网络请求；切换、暂停、倍速与拖动进度条都按当前片时刻对时。
// 元素池跟 payload.assets 用到的源集合绑定：离开块只暂停不销毁，dispose 才释放。
import type { ExportPayload } from './types.ts';
import { voicesAtFilm } from '../../runtime/audio.ts';
import type { AudioVoice } from '../../runtime/audio.ts';
import { AudioEngine } from '../clip/audio-engine.ts';

export interface ExportAudio {
  sync(t: number, playing: boolean, speed: number): void;
  dispose(): void;
}

export interface ExportAudioOptions {
  /** 测试注入假 Audio 工厂；默认 `new Audio()`。 */
  readonly createAudio?: () => HTMLAudioElement;
  /** 测试注入时钟；默认 `performance.now()`。 */
  readonly now?: () => number;
}

/** 预热计划：主轨 + 各段子轨用到的全部音频源（key 口径与 runtime/audio 一致）。 */
function buildPlan(payload: ExportPayload): Map<string, { readonly url: string }> {
  const plan = new Map<string, { readonly url: string }>();
  const add = (key: string, src: string): void => {
    const url = payload.assets[src];
    if (url !== undefined) plan.set(key, { url });
  };
  for (const block of payload.project.mainAudio ?? []) {
    if (block.src !== '') add(`main:${block.id}`, block.src);
  }
  for (const clip of payload.clips) {
    for (const block of clip.audio ?? []) {
      if (block.src !== '') add(`clip:${clip.id}:${block.id}`, block.src);
    }
  }
  return plan;
}

export function createExportAudio(payload: ExportPayload, options: ExportAudioOptions = {}): ExportAudio {
  const engine = new AudioEngine(options);
  engine.prewarm(buildPlan(payload));

  return {
    sync(t, playing, speed) {
      const voices: AudioVoice[] = voicesAtFilm(payload.project, payload.clips, t);
      engine.sync(voices, playing, speed);
    },
    dispose() {
      engine.dispose();
    },
  };
}

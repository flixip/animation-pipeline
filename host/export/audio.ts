// 导出单 HTML 的视频播放器音频调度：内嵌 data URL + 与播放时钟同步的主轨 / 子轨混音。
// 不引框架、不发网络请求；切换、暂停、倍速与拖动进度条都按当前片时刻对时。
import type { ExportPayload } from './types.ts';
import { voicesAtFilm } from '../../runtime/audio.ts';
import type { AudioVoice } from '../../runtime/audio.ts';

export interface ExportAudio {
  sync(t: number, playing: boolean, speed: number): void;
  dispose(): void;
}

export function createExportAudio(payload: ExportPayload): ExportAudio {
  const pool = new Map<string, HTMLAudioElement>();
  const release = (el: HTMLAudioElement): void => {
    el.pause();
    el.removeAttribute('src');
    el.load();
  };
  const apply = (el: HTMLAudioElement, voice: AudioVoice, url: string, playing: boolean, speed: number): void => {
    if (el.dataset.src !== url) {
      el.dataset.src = url;
      el.src = url;
      el.load();
    }
    el.volume = Math.min(1, Math.max(0, voice.volume));
    el.muted = voice.muted;
    el.playbackRate = speed;
    if (!playing) {
      if (!el.paused) el.pause();
      return;
    }
    if (el.readyState >= 1 && (el.paused || Math.abs(el.currentTime - voice.sourceTime) > 0.35)) {
      try {
        el.currentTime = voice.sourceTime;
      } catch {
        // 元数据未就绪：下一帧再对时。
      }
    }
    if (el.paused) void el.play().catch(() => undefined);
  };
  return {
    sync(t, playing, speed) {
      const voices = voicesAtFilm(payload.project, payload.clips, t);
      const alive = new Set<string>();
      for (const voice of voices) {
        const url = payload.assets[voice.src];
        if (url === undefined) continue;
        alive.add(voice.key);
        let el = pool.get(voice.key);
        if (el === undefined) {
          el = new Audio();
          el.preload = 'auto';
          pool.set(voice.key, el);
        }
        apply(el, voice, url, playing, speed);
      }
      for (const [key, el] of pool) {
        if (alive.has(key)) continue;
        release(el);
        pool.delete(key);
      }
    },
    dispose() {
      for (const el of pool.values()) release(el);
      pool.clear();
    },
  };
}
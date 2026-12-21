// 剪辑区试听：按当前轴 / 时刻调度主轨与子轨音频元素，停在暂停或卸载时释放。
// 与画布播放用同一套时间状态：片段内轴只播子轨；主轴成片播主轨 + 各段子轨（混音）。
import { useEffect, useRef } from 'react';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import type { WriterTarget } from '../store/dispatch.ts';
import { voicesAtClip, voicesAtFilm } from '../../runtime/audio.ts';
import type { AudioVoice } from '../../runtime/audio.ts';
import { audioAssetUrl } from './audio-meta.ts';

export interface AudioPlaybackOptions {
  readonly axis: 'main' | 'clip';
  readonly clip: ClipCore | null;
  readonly project: Project;
  readonly clips: readonly ClipCore[];
  readonly t: number;
  readonly filmT: number;
  readonly playing: boolean;
  readonly filmPlaying: boolean;
  readonly target: WriterTarget | null;
}

function releaseElement(el: HTMLAudioElement): void {
  el.pause();
  el.removeAttribute('src');
  el.load();
}

function applyVoice(el: HTMLAudioElement, voice: AudioVoice, playing: boolean): void {
  el.volume = Math.min(1, Math.max(0, voice.volume));
  el.muted = voice.muted;
  if (!playing) {
    if (!el.paused) el.pause();
    return;
  }
  if (el.readyState >= 1) {
    if (el.paused || Math.abs(el.currentTime - voice.sourceTime) > 0.35) {
      try {
        el.currentTime = voice.sourceTime;
      } catch {
        // 元数据未就绪时忽略，下一帧再对时。
      }
    }
  }
  if (el.paused) void el.play().catch(() => undefined);
}

/**
 * 每次渲染后同步一次音频元素（时间轴本来就在 60fps 重渲染，足够跟手）。
 * 空占位 / 未导入（src:''）不发声；主轨超过成片末段的部分不会播到。
 */
export function useAudioPlayback(options: AudioPlaybackOptions): void {
  const { axis, clip, project, clips, t, filmT, playing, filmPlaying, target } = options;
  const poolRef = useRef<Map<string, HTMLAudioElement>>(new Map());

  useEffect(() => {
    const pool = poolRef.current;
    const active = axis === 'main' ? filmPlaying : playing;
    const time = axis === 'main' ? filmT : t;
    const voices = axis === 'main' ? voicesAtFilm(project, clips, time) : voicesAtClip(clip, time);
    const alive = new Set<string>();
    for (const voice of voices) {
      const url = audioAssetUrl(target, voice.src);
      if (url === null) continue;
      alive.add(voice.key);
      let el = pool.get(voice.key);
      if (el === undefined) {
        el = new Audio();
        el.preload = 'auto';
        pool.set(voice.key, el);
      }
      if (el.dataset.src !== url) {
        el.dataset.src = url;
        el.src = url;
        el.load();
      }
      applyVoice(el, voice, active);
    }
    for (const [key, el] of pool) {
      if (alive.has(key)) continue;
      releaseElement(el);
      pool.delete(key);
    }
  });

  useEffect(() => {
    const pool = poolRef.current;
    return () => {
      for (const el of pool.values()) releaseElement(el);
      pool.clear();
    };
  }, []);
}
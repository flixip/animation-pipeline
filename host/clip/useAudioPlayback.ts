// 剪辑区试听：按当前轴 / 时刻调度主轨与子轨音频元素。
// 子轴：主轨 BGM（按片段全局起点换算）+ 当前段子轨；主轴成片：主轨 + 各段子轨（混音）。
// 元素池生命周期跟当前轴音频源集合绑定：离开块只暂停不销毁，切轴 / 换工程 / 卸载才释放。
import { useEffect, useRef } from 'react';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import type { WriterTarget } from '../store/dispatch.ts';
import { voicesAtClipPreview, voicesAtFilm } from '../../runtime/audio.ts';
import type { AudioVoice } from '../../runtime/audio.ts';
import { audioAssetUrl } from './audio-meta.ts';
import { AudioEngine } from './audio-engine.ts';

export interface AudioPlaybackOptions {
  readonly axis: 'main' | 'clip';
  readonly clip: ClipCore | null;
  /** 当前片段在成片时间轴上的起点（秒）：片段内轴用它把主轨 BGM 换到全片时刻。 */
  readonly clipStart?: number;
  readonly project: Project;
  readonly clips: readonly ClipCore[];
  readonly t: number;
  readonly filmT: number;
  readonly playing: boolean;
  readonly filmPlaying: boolean;
  readonly target: WriterTarget | null;
}

interface PlanEntry {
  readonly url: string;
}

/** 从工程 / 片段派生「该轴会播到的全部音频源」预热计划（key 与 runtime/audio 的前缀口径一致）。 */
function buildPlan(options: AudioPlaybackOptions): Map<string, PlanEntry> {
  const plan = new Map<string, PlanEntry>();
  const add = (key: string, src: string): void => {
    const url = audioAssetUrl(options.target, src);
    if (url !== null) plan.set(key, { url });
  };
  for (const block of options.project.mainAudio ?? []) {
    if (block.src !== '') add(`main:${block.id}`, block.src);
  }
  if (options.axis === 'main') {
    for (const clip of options.clips) {
      for (const block of clip.audio ?? []) {
        if (block.src !== '') add(`clip:${clip.id}:${block.id}`, block.src);
      }
    }
  } else if (options.clip !== null) {
    for (const block of options.clip.audio ?? []) {
      if (block.src !== '') add(`clip:${block.id}`, block.src);
    }
  }
  return plan;
}

/**
 * 每次渲染后同步一次音频元素（时间轴本来就在 60fps 重渲染，足够跟手）。
 * 空占位 / 未导入（src:''）不发声；主轨超过成片末段的部分不会播到。
 */
export function useAudioPlayback(options: AudioPlaybackOptions): void {
  const { axis, clip, clipStart = 0, project, clips, t, filmT, playing, filmPlaying, target } = options;
  const engineRef = useRef<AudioEngine | null>(null);
  if (engineRef.current === null) engineRef.current = new AudioEngine();
  const engine = engineRef.current;

  // 预热：轴 / 工程 / 片段 / 资产目标变化时，把该轴会播到的全部音频源提前挂好并预载。
  useEffect(() => {
    engine.prewarm(buildPlan(options));
  }, [engine, axis, project, clips, clip, clipStart, target]);

  // 每帧同步当前应响的声音；离开块只暂停，不销毁元素。
  useEffect(() => {
    const active = axis === 'main' ? filmPlaying : playing;
    const time = axis === 'main' ? filmT : t;
    const voices: AudioVoice[] =
      axis === 'main' ? voicesAtFilm(project, clips, time) : voicesAtClipPreview(project, clip, clipStart, time);
    engine.sync(voices, active, 1);
  });

  useEffect(() => () => engine.dispose(), [engine]);
}

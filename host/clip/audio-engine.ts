// 编辑器试听与导出播放器共用的音频调度引擎：无 React、无 Node 内置模块，可被导出 bundle 直接打包。
// 职责：预热（提前建元素并 preload）、元素池复用（离开块只暂停不销毁）、启动定位（先定位再播，不吞开头）、
// 播放中漂移纠偏（seeking 中 / 纠偏冷却期内不重复写 currentTime）。
import type { AudioVoice } from '../../runtime/audio.ts';

/** 播放中偏离源位置超过该阈值（秒）才做漂移纠偏。 */
export const RESYNC_DRIFT = 0.35;
/** 两次纠偏定位之间的冷却窗口（ms）：保留 098ad36 的 Range seek 防抖语义。 */
export const SEEK_COOLDOWN_MS = 250;

/** 定位判定容差（秒）：currentTime 与目标差这么小就不再写。 */
const SEEK_EPS = 0.05;

export interface AudioEngineOptions {
  /** 测试注入假 Audio 工厂；默认 `new Audio()`。 */
  createAudio?: () => HTMLAudioElement;
  /** 测试注入时钟；默认 `performance.now()`。 */
  now?: () => number;
}

export interface AudioPlanEntry {
  readonly url: string;
}

type TrackPhase = 'idle' | 'pending' | 'playing';

interface Track {
  readonly el: HTMLAudioElement;
  phase: TrackPhase;
  /** 本次启动锚定的源位置（首次 active 那帧的 sourceTime）；暂停 / 离开块时清空。 */
  onset: number | null;
  /** 启动滞后额度（秒）：pending 迟到造成的既有滞后；正常启动为 0。落后超出额度 + 漂移容差才向前 seek。 */
  startAllowLag: number;
  seekedAt: number;
  lastUrl: string;
}

/**
 * 音频元素池 + 逐帧调度。元素生命周期跟「当前轴会播到的源集合」绑定：
 * 计划内元素离开块只暂停、保留缓冲与 src；只有源列表变化 / 切轴 / 切工程 / 卸载才释放。
 */
export class AudioEngine {
  private readonly tracks = new Map<string, Track>();
  private readonly createAudio: () => HTMLAudioElement;
  private readonly now: () => number;

  constructor(options: AudioEngineOptions = {}) {
    this.createAudio = options.createAudio ?? (() => new Audio());
    this.now = options.now ?? (() => performance.now());
  }

  /** 预热：保证计划内每个 key 都有已挂 src 并预载的元素；计划外元素释放。 */
  prewarm(plan: ReadonlyMap<string, AudioPlanEntry>): void {
    for (const [key, entry] of plan) {
      const track = this.tracks.get(key);
      if (track === undefined) this.tracks.set(key, this.makeTrack(entry.url));
      else if (track.lastUrl !== entry.url) this.bindUrl(track, entry.url);
    }
    const stale: string[] = [];
    for (const [key, track] of this.tracks) {
      if (!plan.has(key)) {
        this.release(track);
        stale.push(key);
      }
    }
    for (const key of stale) this.tracks.delete(key);
  }

  /** 每帧同步当前应响的声音；active=false 时只暂停、保留缓冲与 src。 */
  sync(voices: readonly AudioVoice[], active: boolean, speed: number): void {
    const alive = new Set<string>();
    for (const voice of voices) {
      alive.add(voice.key);
      const track = this.tracks.get(voice.key);
      if (track === undefined) continue; // 计划外声音：预热应已覆盖，兜底跳过。
      this.syncTrack(track, voice, active, speed);
    }
    for (const [key, track] of this.tracks) {
      if (alive.has(key)) continue;
      if (!track.el.paused) track.el.pause();
      track.phase = 'idle'; // 暂停后复位：恢复时按启动定位，不走播放中漂移纠偏。
      track.onset = null; // 清掉旧锚点：重新进入时从新块的源位置起播。
      track.startAllowLag = 0;
    }
  }

  /** 释放全部元素（卸载 / 切工程）。 */
  dispose(): void {
    for (const track of this.tracks.values()) this.release(track);
    this.tracks.clear();
  }

  private makeTrack(url: string): Track {
    const el = this.createAudio();
    el.preload = 'auto';
    el.dataset.src = url;
    el.src = url;
    el.load();
    return { el, phase: 'idle', onset: null, startAllowLag: 0, seekedAt: -Infinity, lastUrl: url };
  }

  private bindUrl(track: Track, url: string): void {
    track.lastUrl = url;
    track.el.dataset.src = url;
    track.el.src = url;
    track.el.load();
    track.phase = 'idle';
    track.onset = null;
    track.startAllowLag = 0;
    track.seekedAt = -Infinity;
  }

  private release(track: Track): void {
    track.el.pause();
    track.el.removeAttribute('src');
    track.el.load();
  }

  private syncTrack(track: Track, voice: AudioVoice, active: boolean, speed: number): void {
    const el = track.el;
    el.volume = Math.min(1, Math.max(0, voice.volume));
    el.muted = voice.muted;
    el.playbackRate = speed;
    if (!active) {
      if (!el.paused) el.pause();
      track.phase = 'idle'; // 暂停后复位：恢复时按启动定位，不走播放中漂移纠偏。
      track.onset = null; // 清掉旧锚点：重新进入时从新块的源位置起播。
      track.startAllowLag = 0;
      return;
    }
    if (track.phase === 'playing') {
      this.resync(track, voice.sourceTime);
    } else if (!this.startAt(track, voice.sourceTime)) {
      return; // 元数据未就绪：等就绪定位后再播，不从 0 起播。
    }
    if (el.paused) void el.play().catch(() => undefined);
  }

  /** 启动窗口：先定位到 onset（首帧锚定的源位置）再播；元数据未就绪就待就绪后再定位，绝不由 0 前追跳字。返回是否已进入播放态。 */
  private startAt(track: Track, sourceTime: number): boolean {
    const el = track.el;
    if (el.readyState < 1) {
      if (track.onset === null) track.onset = sourceTime; // 锚定本次启动的源位置，pending 期间头往前走也不改锚点。
      track.phase = 'pending';
      return false;
    }
    const onset = track.onset ?? sourceTime;
    // pending 迟到造成的既有滞后记为额度；正常启动额度为 0。落后超出额度 + 漂移容差才向前 seek。
    track.startAllowLag = Math.max(0, sourceTime - onset);
    const target = Math.max(0, onset);
    if (Math.abs(el.currentTime - target) > SEEK_EPS) {
      try {
        el.currentTime = target;
        track.seekedAt = this.now();
      } catch {
        // 元数据未就绪：下一帧再对时。
      }
    }
    track.phase = 'playing';
    return true;
  }

  /** 已在正常播放后的漂移纠偏：领先向后 seek（不切字）；落后只有超出启动额度 + 漂移容差才向前 seek；seeking 中 / 冷却期内不重复写。 */
  private resync(track: Track, sourceTime: number): void {
    const el = track.el;
    if (el.readyState < 1 || el.seeking) return;
    const sinceSeek = this.now() - track.seekedAt;
    if (sinceSeek <= SEEK_COOLDOWN_MS) return;
    const lag = sourceTime - el.currentTime; // >0 落后播放头；<0 领先播放头
    if (lag <= -RESYNC_DRIFT) {
      this.seekTo(track, sourceTime); // 领先：向后 seek 安全。
      return;
    }
    if (lag > track.startAllowLag + RESYNC_DRIFT) {
      this.seekTo(track, sourceTime); // 落后超出启动额度：向前 seek 回正。
    }
    // 滞后在启动额度内：容忍既有滞后，不向前切掉 onset 这段内容。
  }

  private seekTo(track: Track, sourceTime: number): void {
    try {
      track.el.currentTime = Math.max(0, sourceTime);
      track.seekedAt = this.now();
    } catch {
      // 元数据未就绪：下一帧再对时。
    }
  }
}

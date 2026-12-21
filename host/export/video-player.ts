// 视频播放器版导出壳：连续成片时间轴（filmFrameAt），播放/暂停/拖动/倍速/全屏。
// 不引框架、不发网络请求；首帧默认暂停，支持 ?t= 定格调试与空格/方向键快捷操作。
import type { ExportPayload } from './types.ts';
import type { ExportRuntime } from './stage.ts';
import { createExportAudio } from './audio.ts';
import type { ExportAudio } from './audio.ts';
import { buildFilmTimeline, filmFrameAt } from '../../runtime/film.ts';
import { bindFullscreen, formatClock, q, query } from './dom.ts';
import { svgIcon } from './icons.ts';
import { drawExportFrame } from './stage.ts';

interface VideoState {
  t: number;
  total: number;
  playing: boolean;
  speed: number;
  scrubbing: boolean;
  lastTs: number;
  raf: number;
}

interface PlaybackActions {
  readonly togglePlay: () => void;
  readonly seekTo: (t: number) => void;
  readonly stop: () => void;
}

const SHELL_HTML = `
<div class="vp-shell" data-testid="export-video" id="film-player">
  <header class="vp-head">
    <div class="vp-brand">
      <span class="vp-dot"></span>
      <span class="vp-title" data-testid="vp-title"></span>
      <span class="film-badge">${svgIcon('film', 13)}视频播放器</span>
    </div>
    <div class="vp-meta">
      <span data-testid="vp-meta"></span>
      <span class="vp-hint"><kbd class="film-kbd">空格</kbd> 播放 · <kbd class="film-kbd">F</kbd> 全屏</span>
    </div>
  </header>
  <main class="vp-stage-wrap">
    <canvas class="vp-stage" data-testid="vp-canvas"></canvas>
  </main>
  <footer class="vp-bar">
    <button type="button" class="film-btn icon-only" data-testid="vp-play" title="播放 / 暂停（空格）" aria-label="播放"></button>
    <span class="vp-time" data-testid="vp-time"></span>
    <input class="vp-seek" data-testid="vp-seek" type="range" min="0" max="1" step="0.01" value="0" aria-label="播放进度" />
    <select class="vp-speed" data-testid="vp-speed" title="播放速度">
      <option value="0.5">0.5×</option>
      <option value="0.75">0.75×</option>
      <option value="1" selected>1×</option>
      <option value="1.25">1.25×</option>
      <option value="1.5">1.5×</option>
      <option value="2">2×</option>
    </select>
    <button type="button" class="film-btn icon-only" data-testid="vp-full" title="全屏（F）" aria-label="全屏"></button>
  </footer>
</div>`;

const parseInitialTime = (total: number): number => {
  const raw = new URLSearchParams(window.location.search).get('t');
  const value = raw === null ? 0 : Number(raw);
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), total) : 0;
};

function renderVideo(
  shell: HTMLElement,
  canvas: HTMLCanvasElement,
  runtime: ExportRuntime,
  state: VideoState,
  audio: ExportAudio,
): void {
  const el = {
    time: q(shell, 'vp-time'),
    seek: q<HTMLInputElement>(shell, 'vp-seek'),
    play: q<HTMLButtonElement>(shell, 'vp-play'),
  };
  const frame = filmFrameAt(runtime.payload.clips, state.t, runtime.payload.project);
  if (frame !== null) drawExportFrame(runtime, canvas, frame);
  shell.dataset.time = state.t.toFixed(3);
  shell.dataset.total = state.total.toFixed(3);
  shell.dataset.playing = state.playing ? '1' : '0';
  shell.dataset.clip = frame?.clipId ?? '';
  shell.dataset.transition = frame?.transition?.kind ?? '';
  el.time.textContent = `${formatClock(state.t)} / ${formatClock(state.total)}`;
  if (!state.scrubbing) el.seek.value = String(state.t);
  el.seek.style.setProperty('--p', `${state.total > 0 ? (state.t / state.total) * 100 : 0}%`);
  const mode = state.playing ? 'playing' : 'paused';
  if (el.play.dataset.state !== mode) {
    el.play.dataset.state = mode;
    el.play.innerHTML = svgIcon(state.playing ? 'pause' : 'play', 17);
    el.play.setAttribute('aria-label', state.playing ? '暂停' : '播放');
  }
  audio.sync(state.t, state.playing, state.speed);
}

function bindVideoKeyboard(state: VideoState, actions: Pick<PlaybackActions, 'togglePlay' | 'seekTo'> & { fullscreen: () => void }): void {
  window.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName;
    if (tag === 'SELECT' || (tag === 'INPUT' && (target as HTMLInputElement).type !== 'range')) return;
    if (event.code === 'Space') {
      event.preventDefault();
      actions.togglePlay();
    } else if (event.code === 'ArrowLeft') {
      event.preventDefault();
      actions.seekTo(state.t - (event.shiftKey ? 5 : 1));
    } else if (event.code === 'ArrowRight') {
      event.preventDefault();
      actions.seekTo(state.t + (event.shiftKey ? 5 : 1));
    } else if (event.code === 'Home') {
      event.preventDefault();
      actions.seekTo(0);
    } else if (event.code === 'End') {
      event.preventDefault();
      actions.seekTo(state.total);
    } else if (event.key === 'f' || event.key === 'F') {
      event.preventDefault();
      actions.fullscreen();
    }
  });
}

/** 播放时钟 + 进度条拖动；mount 只做 DOM 与快捷键接线。 */
function createPlayback(
  shell: HTMLElement,
  canvas: HTMLCanvasElement,
  runtime: ExportRuntime,
  state: VideoState,
  seek: HTMLInputElement,
  audio: ExportAudio,
): PlaybackActions {
  const render = (): void => renderVideo(shell, canvas, runtime, state, audio);
  const tick = (stamp: number): void => {
    if (!state.playing) return;
    const dt = Math.min(Math.max((stamp - state.lastTs) / 1000, 0), 0.1);
    state.lastTs = stamp;
    state.t = Math.min(state.total, state.t + dt * state.speed);
    if (state.t >= state.total - 1e-6) state.playing = false;
    render();
    if (state.playing) state.raf = requestAnimationFrame(tick);
  };
  const pause = (): void => {
    state.playing = false;
    cancelAnimationFrame(state.raf);
    render();
  };
  const play = (): void => {
    if (state.total <= 0) return;
    if (state.t >= state.total - 1e-4) state.t = 0;
    state.playing = true;
    state.lastTs = performance.now();
    render();
    state.raf = requestAnimationFrame(tick);
  };
  const seekTo = (next: number): void => {
    state.t = Math.min(Math.max(next, 0), state.total);
    state.lastTs = performance.now();
    render();
  };
  seek.addEventListener('pointerdown', () => {
    state.scrubbing = true;
  });
  seek.addEventListener('input', () => seekTo(Number(seek.value)));
  const endScrub = (): void => {
    if (!state.scrubbing) return;
    state.scrubbing = false;
    state.lastTs = performance.now();
    render();
  };
  seek.addEventListener('pointerup', endScrub);
  seek.addEventListener('change', endScrub);
  window.addEventListener('pointerup', endScrub);
  return {
    togglePlay: () => (state.playing ? pause() : play()),
    seekTo,
    stop: () => cancelAnimationFrame(state.raf),
  };
}

/** 挂载视频播放器到 #film-root。返回 stop 用于调试/测试清理。 */
export function mountVideoPlayer(root: HTMLElement, runtime: ExportRuntime): () => void {
  const payload: ExportPayload = runtime.payload;
  const total = buildFilmTimeline(payload.clips).total;
  root.innerHTML = SHELL_HTML;
  const shell = query<HTMLElement>(root, '#film-player');
  const canvas = q<HTMLCanvasElement>(shell, 'vp-canvas');
  canvas.width = payload.project.output.w;
  canvas.height = payload.project.output.h;
  q(shell, 'vp-title').textContent = payload.project.title || '未命名成片';
  q(shell, 'vp-meta').textContent = `${payload.project.output.w}×${payload.project.output.h} · ${payload.project.fps ?? 30}fps · ${payload.clips.length} 段`;
  const seek = q<HTMLInputElement>(shell, 'vp-seek');
  seek.max = String(total);
  const state: VideoState = {
    t: parseInitialTime(total),
    total,
    playing: false,
    speed: 1,
    scrubbing: false,
    lastTs: 0,
    raf: 0,
  };
  const audio = createExportAudio(payload);
  const actions = createPlayback(shell, canvas, runtime, state, seek, audio);
  const playBtn = q<HTMLButtonElement>(shell, 'vp-play');
  playBtn.innerHTML = svgIcon('play', 17);
  playBtn.addEventListener('click', actions.togglePlay);
  const fullBtn = q<HTMLButtonElement>(shell, 'vp-full');
  fullBtn.innerHTML = svgIcon('expand', 16);
  const speed = q<HTMLSelectElement>(shell, 'vp-speed');
  speed.addEventListener('change', () => {
    state.speed = Number(speed.value) || 1;
    shell.dataset.speed = String(state.speed);
    audio.sync(state.t, state.playing, state.speed);
  });
  const stopFull = bindFullscreen(shell, fullBtn, (full) => {
    shell.classList.toggle('film-shell-fullscreen', full);
    fullBtn.innerHTML = svgIcon(full ? 'shrink' : 'expand', 16);
    fullBtn.title = full ? '退出全屏（F）' : '全屏（F）';
    fullBtn.setAttribute('aria-label', full ? '退出全屏' : '全屏');
  });
  bindVideoKeyboard(state, { ...actions, fullscreen: () => fullBtn.click() });
  shell.dataset.speed = '1';
  renderVideo(shell, canvas, runtime, state, audio);
  return () => {
    actions.stop();
    audio.dispose();
    stopFull();
  };
}
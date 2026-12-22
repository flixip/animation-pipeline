// audio-engine：预热、元素池复用、启动定位（不吞开头）、播放中漂移纠偏与冷却。
// 工厂注入假 Audio，可手动模拟 400ms 级加载延迟与 seeking 状态。
import { describe, expect, it } from 'vitest';
import { AudioEngine, RESYNC_DRIFT, SEEK_COOLDOWN_MS } from '../../host/clip/audio-engine.ts';
import type { AudioVoice } from '../../runtime/audio.ts';
import { trackedAudioFactory } from '../support/fake-audio.ts';

const EPS = 1e-6;

function voice(over: Partial<AudioVoice> = {}): AudioVoice {
  return { key: 'clip:v', src: 'media/a.wav', sourceTime: 0, volume: 1, muted: false, ...over };
}

function makeEngine() {
  const factory = trackedAudioFactory();
  let now = 0;
  const engine = new AudioEngine({ createAudio: factory.createAudio, now: () => now });
  return { engine, elements: factory.elements, advance: (ms: number) => { now += ms; } };
}

describe('AudioEngine · 预热与复用', () => {
  it('挂载即预热：计划内音频提前建元素、preload=auto 并 load，未播放头到时不 play', () => {
    const { engine, elements } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    expect(elements).toHaveLength(1);
    const el = elements[0]!;
    expect(el.preload).toBe('auto');
    expect(el.src).toBe('data:a.wav');
    expect(el.loadCalls).toBe(1);
    expect(el.paused).toBe(true);
    expect(el.playCalls).toBe(0);
  });

  it('离开块只暂停不销毁：保留 src 与缓冲，不重新 load', () => {
    const { engine, elements } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const el = elements[0]!;
    el.readyState = 4;
    engine.sync([voice({ sourceTime: 1 })], true, 1);
    expect(el.paused).toBe(false);

    engine.sync([], true, 1);
    expect(el.paused).toBe(true);
    expect(el.srcRemoved).toBe(false);
    expect(el.src).toBe('data:a.wav');
    expect(el.loadCalls).toBe(1);
  });

  it('第二次经过复用同一元素：不重设 src / 不重新 load，定位到新的 sourceTime', () => {
    const { engine, elements } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const first = elements[0]!;
    first.readyState = 4;
    engine.sync([voice({ sourceTime: 1 })], true, 1);
    engine.sync([], true, 1);

    engine.sync([voice({ sourceTime: 2 })], true, 1);
    expect(elements[0]).toBe(first);
    expect(first.loadCalls).toBe(1);
    expect(first.srcRemoved).toBe(false);
    expect(first.currentTime).toBeCloseTo(2, 6);
  });

  it('计划收缩 / 卸载才释放：pause + removeAttribute(src) + load；dispose 清空全部', () => {
    const { engine, elements } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const el = elements[0]!;
    engine.prewarm(new Map());
    expect(el.paused).toBe(true);
    expect(el.srcRemoved).toBe(true);
    expect(el.loadCalls).toBe(2);

    const second = makeEngine();
    second.engine.prewarm(new Map([['clip:a', { url: 'data:a.wav' }], ['clip:b', { url: 'data:b.wav' }]]));
    expect(second.elements).toHaveLength(2);
    second.engine.dispose();
    expect(second.elements.every((item) => item.paused && item.srcRemoved)).toBe(true);
  });
});

describe('AudioEngine · 启动不吞开头', () => {
  it('首次经过模拟 400ms 加载延迟：就绪前不 play，就绪后先定位到块起点再播，不向前跳字', () => {
    const { engine, elements, advance } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const el = elements[0]!;

    // 播放头进入块，但元数据未就绪（模拟 400ms 延迟）。
    engine.sync([voice({ sourceTime: 1.2 })], true, 1);
    expect(el.playCalls).toBe(0);
    expect(el.paused).toBe(true);
    expect(el.currentTime).toBe(0);

    advance(400);
    el.readyState = 4;
    el.currentTime = 0;
    engine.sync([voice({ sourceTime: 1.2 })], true, 1);
    // 定位在播放之前：currentTime 落在块起点源位置，没有跳到播放头当前时刻之后。
    expect(el.playCalls).toBe(1);
    expect(el.currentTime).toBeCloseTo(1.2, 6);
    expect(el.currentTime).toBeLessThanOrEqual(1.2 + EPS);
  });

  it('从块中段（srcOffset>0）启动：先定位到 sourceTime，不从 0 起播再前追', () => {
    const { engine, elements } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const el = elements[0]!;
    el.readyState = 4;
    el.currentTime = 0;
    engine.sync([voice({ sourceTime: 2.5 })], true, 1);
    expect(el.currentTime).toBeCloseTo(2.5, 6);
    expect(el.playCalls).toBe(1);
  });

  it('未就绪期间再次同步：仍不 play，位置记为待定位', () => {
    const { engine, elements } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const el = elements[0]!;
    engine.sync([voice({ sourceTime: 1 })], true, 1);
    engine.sync([voice({ sourceTime: 1.4 })], true, 1);
    expect(el.playCalls).toBe(0);
    expect(el.paused).toBe(true);
  });

  it('pending 期间播放头前进：就绪后定位到 onset（首帧源位置），不追到当帧头位置', () => {
    const { engine, elements, advance } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const el = elements[0]!;

    // 首帧进入块，音频未就绪：锚定 onset=1.2。
    engine.sync([voice({ sourceTime: 1.2 })], true, 1);
    expect(el.playCalls).toBe(0);

    // pending 期间头走到 1.6；音频就绪后先定位到 onset，不从 0 起播也不向前追头。
    advance(400);
    el.readyState = 4;
    el.currentTime = 0;
    engine.sync([voice({ sourceTime: 1.6 })], true, 1);
    expect(el.currentTime).toBeCloseTo(1.2, 6);
    expect(el.playCalls).toBe(1);

    // 后续帧跨过冷却期：头继续走，元素滞后在启动额度内，不向前 seek 切掉开头。
    advance(300);
    for (const head of [1.65, 1.7, 1.75]) {
      engine.sync([voice({ sourceTime: head })], true, 1);
      expect(el.currentTime).toBeCloseTo(1.2, 6);
    }
  });

  it('pending 迟到 2s 就绪：定位在 onset，额度内容忍既有滞后，不向前跳切开头', () => {
    const { engine, elements, advance } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const el = elements[0]!;

    engine.sync([voice({ sourceTime: 1.2 })], true, 1); // pending，onset=1.2
    advance(2000);
    el.readyState = 4;
    el.currentTime = 0;
    engine.sync([voice({ sourceTime: 3.2 })], true, 1); // 迟到 2s：定位 onset，不追到 3.2
    expect(el.currentTime).toBeCloseTo(1.2, 6);

    // 后续帧跨过冷却期：头继续走，滞后未超出启动额度 + 0.35，不向前 seek 切掉开头。
    advance(300);
    for (const head of [3.3, 3.4, 3.5]) {
      engine.sync([voice({ sourceTime: head })], true, 1);
      expect(el.currentTime).toBeCloseTo(1.2, 6);
    }
  });

  it('pending 期间离开块 / 暂停：清掉锚点；重新进入从新块的源位置起播', () => {
    const { engine, elements } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const el = elements[0]!;

    engine.sync([voice({ sourceTime: 1.2 })], true, 1); // pending，onset=1.2
    engine.sync([], true, 1); // 离开块：锚点清空
    expect(el.paused).toBe(true);

    // 新块源位置 2.0，仍未就绪：锚点应为 2.0，不残留旧的 1.2。
    el.readyState = 0;
    engine.sync([voice({ sourceTime: 2.0 })], true, 1);
    el.readyState = 4;
    el.currentTime = 0;
    engine.sync([voice({ sourceTime: 2.0 })], true, 1);
    expect(el.currentTime).toBeCloseTo(2.0, 6);
  });
});

describe('AudioEngine · 播放中漂移纠偏', () => {
  it('真实漂移超过 0.35s 才纠偏；seeking 中不写 currentTime', () => {
    const { engine, elements, advance } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const el = elements[0]!;
    el.readyState = 4;
    engine.sync([voice({ sourceTime: 1 })], true, 1);
    advance(SEEK_COOLDOWN_MS + 100);

    el.currentTime = 1 + RESYNC_DRIFT + 0.1;
    el.seeking = true;
    engine.sync([voice({ sourceTime: 1 })], true, 1);
    expect(el.currentTime).toBeCloseTo(1 + RESYNC_DRIFT + 0.1, 6);

    el.seeking = false;
    engine.sync([voice({ sourceTime: 1 })], true, 1);
    expect(el.currentTime).toBeCloseTo(1, 6);
  });

  it('刚纠偏 250ms 冷却期内不重复 seek；冷却后继续纠偏，回绕也能向后定位', () => {
    const { engine, elements, advance } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const el = elements[0]!;
    el.readyState = 4;
    engine.sync([voice({ sourceTime: 1 })], true, 1);

    el.currentTime = 1.2;
    advance(SEEK_COOLDOWN_MS - 50);
    engine.sync([voice({ sourceTime: 1 })], true, 1);
    expect(el.currentTime).toBeCloseTo(1.2, 6); // 冷却期内不 seek

    advance(100);
    engine.sync([voice({ sourceTime: 0.3 })], true, 1);
    expect(el.currentTime).toBeCloseTo(0.3, 6); // 循环回绕：向后定位
  });

  it('正常启动后播放中被拉开 1.0s（0.35<lag<1.5）：冷却后仍向前纠偏到当前 sourceTime（回归保护）', () => {
    const { engine, elements, advance } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const el = elements[0]!;
    el.readyState = 4;
    engine.sync([voice({ sourceTime: 1 })], true, 1);
    advance(SEEK_COOLDOWN_MS + 100);

    // 播放头前跳到 2.0，元素落后 1.0s：正常启动额度为 0，超 0.35 即向前纠偏。
    engine.sync([voice({ sourceTime: 2 })], true, 1);
    expect(el.currentTime).toBeCloseTo(2, 6);

    advance(300);
    // 领先 0.5s：向后 seek 回正。
    el.currentTime = 4;
    engine.sync([voice({ sourceTime: 3.5 })], true, 1);
    expect(el.currentTime).toBeCloseTo(3.5, 6);
  });

  it('暂停态：只暂停不纠偏；恢复后按真实漂移对时', () => {
    const { engine, elements } = makeEngine();
    engine.prewarm(new Map([['clip:v', { url: 'data:a.wav' }]]));
    const el = elements[0]!;
    el.readyState = 4;
    engine.sync([voice({ sourceTime: 1 })], true, 1);

    engine.sync([voice({ sourceTime: 1 })], false, 1);
    expect(el.paused).toBe(true);
    el.currentTime = 3;
    engine.sync([voice({ sourceTime: 1.2 })], false, 1);
    expect(el.currentTime).toBeCloseTo(3, 6); // 暂停拖动不纠偏

    engine.sync([voice({ sourceTime: 1.2 })], true, 1);
    expect(el.currentTime).toBeCloseTo(1.2, 6);
  });
});

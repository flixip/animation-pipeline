// @vitest-environment happy-dom
// 导出单 HTML 播放器音频调度：预热全部内嵌音频、首过不吞开头、拖动 / 倍速 / 二过复用。
import { describe, expect, it } from 'vitest';
import { createExportAudio } from '../../host/export/audio.ts';
import type { ExportPayload } from '../../host/export/types.ts';
import { trackedAudioFactory } from '../support/fake-audio.ts';

const payload: ExportPayload = {
  kind: 'video',
  project: {
    version: 1,
    id: 'p',
    title: '成片',
    clips: [],
    output: { w: 400, h: 300 },
    framing: { aspect: 4 / 3, lock: true },
    prototypes: [],
    mainAudio: [{ id: 'bgm', src: 'media/bgm.mp3', at: 0, dur: 10 }],
  },
  clips: [
    {
      id: 'c1',
      duration: 4,
      exit: { kind: 'cut' },
      instances: [],
      audio: [{ id: 'v', src: 'media/v.wav', at: 1, dur: 2 }],
    },
  ],
  prototypes: [],
  codes: {},
  assets: { 'media/bgm.mp3': 'data:a/mp3;base64,bgm', 'media/v.wav': 'data:a/wav;base64,v' },
  plans: [],
};

function setup() {
  const factory = trackedAudioFactory();
  const audio = createExportAudio(payload, { createAudio: factory.createAudio });
  return { audio, bgm: factory.elements[0]!, voice: factory.elements[1]! };
}

describe('createExportAudio · 预热', () => {
  it('mount / 首帧默认暂停时预热 payload.assets 用到的全部音频，不发请求不 play', () => {
    const { bgm, voice } = setup();
    expect(bgm.src).toBe('data:a/mp3;base64,bgm');
    expect(voice.src).toBe('data:a/wav;base64,v');
    expect(bgm.preload).toBe('auto');
    expect(voice.preload).toBe('auto');
    expect(bgm.loadCalls).toBe(1);
    expect(voice.loadCalls).toBe(1);
    expect(bgm.paused).toBe(true);
    expect(voice.paused).toBe(true);
    expect(bgm.playCalls).toBe(0);
    expect(voice.playCalls).toBe(0);
  });
});

describe('createExportAudio · 首过不吞开头', () => {
  it('元数据未就绪先不播；就绪后先定位到 sourceTime 再 play，不向前跳字', () => {
    const { audio, voice } = setup();
    voice.readyState = 0;
    audio.sync(1.5, true, 1);
    expect(voice.playCalls).toBe(0);
    expect(voice.paused).toBe(true);

    voice.readyState = 4;
    voice.currentTime = 0;
    audio.sync(1.5, true, 1);
    expect(voice.playCalls).toBe(1);
    // localT=1.5，block.at=1 → sourceTime=0.5。
    expect(voice.currentTime).toBeCloseTo(0.5, 6);
  });

  it('离开块只暂停保留缓冲；第二次经过复用同一元素，不重新 load', () => {
    const { audio, bgm, voice } = setup();
    bgm.readyState = 4;
    voice.readyState = 4;
    audio.sync(1.5, true, 1);
    audio.sync(0.2, true, 1); // 离开 v 块
    const voiceEl = voice;
    expect(voiceEl.paused).toBe(true);
    expect(voiceEl.srcRemoved).toBe(false);
    const loadCallsBefore = voiceEl.loadCalls;

    audio.sync(1.5, true, 1);
    expect(audio).toBeDefined();
    expect(voiceEl.loadCalls).toBe(loadCallsBefore);
    expect(voiceEl.srcRemoved).toBe(false);
    expect(bgm.playCalls).toBeGreaterThan(0);
  });
});

describe('createExportAudio · 拖动与倍速', () => {
  it('暂停拖动不纠偏；恢复后按片时刻对时', () => {
    const { audio, bgm } = setup();
    bgm.readyState = 4;
    audio.sync(1, true, 1);
    audio.sync(3.9, false, 1);
    bgm.currentTime = 3.9;
    audio.sync(0.2, false, 1);
    expect(bgm.currentTime).toBeCloseTo(3.9, 6);

    audio.sync(0.2, true, 1);
    expect(bgm.currentTime).toBeCloseTo(0.2, 6);
  });

  it('倍速写入 playbackRate，不影响已定位位置', () => {
    const { audio, bgm, voice } = setup();
    bgm.readyState = 4;
    voice.readyState = 4;
    audio.sync(1.5, true, 1.5);
    expect(bgm.playbackRate).toBe(1.5);
    expect(voice.playbackRate).toBe(1.5);
    expect(voice.currentTime).toBeCloseTo(0.5, 6);
  });

  it('dispose 释放全部元素', () => {
    const { audio, bgm, voice } = setup();
    audio.dispose();
    expect(bgm.paused).toBe(true);
    expect(voice.paused).toBe(true);
    expect(bgm.srcRemoved).toBe(true);
    expect(voice.srcRemoved).toBe(true);
  });
});

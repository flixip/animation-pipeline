// 音频纯编辑：占位、导入自动扩展、非破坏裁切、删除与片段时长越界保护。
import { describe, expect, it } from 'vitest';
import type { CoreAudioBlock } from '../../contract/schema/audio';
import type { ClipCore } from '../../contract/schema/clip-core';
import type { Project } from '../../contract/schema/project';
import { AudioEditError } from '../../host/clip/audio-base';
import { addClipAudio, addMainAudio, patchClipAudio, patchMainAudio, removeClipAudio, removeMainAudio } from '../../host/clip/audio-edit';
import { applyImportedSource, importClipAudioSource, importMainAudioSource } from '../../host/clip/audio-import';
import { audioGeometryOf, geometryPatch } from '../../host/clip/audio-read';
import { moveAudioGeometry, resizeAudioGeometry } from '../../host/clip/audio-geometry';
import { patchClipDuration } from '../../host/app/core-edit';

const clip = (over: Partial<ClipCore> = {}): ClipCore => ({
  id: 'intro',
  duration: 4,
  exit: { kind: 'cut' },
  instances: [],
  ...over,
});

const project = (over: Partial<Project> = {}): Project => ({
  version: 1,
  id: 'demo',
  title: 'Demo',
  clips: [],
  output: { w: 1920, h: 1080 },
  framing: { aspect: 16 / 9, lock: true },
  prototypes: [],
  ...over,
});

describe('音频占位添加', () => {
  it('主轨先落 2s 空占位，id 递增', () => {
    const once = addMainAudio(project(), 1.5);
    expect(once.mainAudio).toHaveLength(1);
    expect(once.mainAudio?.[0]).toMatchObject({ id: 'audio', src: '', at: 1.5, dur: 2 });
    const twice = addMainAudio(once, 3);
    expect(twice.mainAudio?.map((b) => b.id)).toEqual(['audio', 'audio-2']);
  });

  it('子轨占位自动延长 clip.duration，避免一加就非法', () => {
    const next = addClipAudio(clip({ duration: 4 }), 3.5);
    expect(next.audio?.[0]).toMatchObject({ src: '', at: 3.5, dur: 2 });
    expect(next.duration).toBe(5.5);
  });

  it('负起点夹到 0', () => {
    expect(addMainAudio(project(), -6).mainAudio?.[0]?.at).toBe(0);
  });
});

describe('音频导入与属性', () => {
  it('首次导入真实音频：占位时长扩到源时长，清掉空占位字段', () => {
    const withAudio = addClipAudio(clip({ duration: 4 }), 0);
    const id = withAudio.audio?.[0]?.id ?? '';
    const next = importClipAudioSource(withAudio, id, 'media/audio/voice.wav', 24.944558);
    expect(next.audio?.[0]).toMatchObject({
      src: 'media/audio/voice.wav',
      dur: 24.945,
      sourceDur: 24.945,
    });
    expect(next.audio?.[0]?.srcOffset).toBeUndefined();
    expect(next.duration).toBe(24.945);
  });

  it('替换已有路径：保留已有裁切时长，srcOffset 超界时夹回', () => {
    const block = { id: 'a', src: 'media/audio/old.wav', at: 0, dur: 8, srcOffset: 6, sourceDur: 20 };
    const next = applyImportedSource(block, 'media/audio/new.wav', 5);
    expect(next).toMatchObject({ src: 'media/audio/new.wav', dur: 8, sourceDur: 5, srcOffset: 4.9 });
  });

  it('主轨导入不改动其它块和工程其他字段', () => {
    const started = addMainAudio(project({ background: '#000' }), 0);
    const id = started.mainAudio?.[0]?.id ?? '';
    const next = importMainAudioSource(started, id, 'media/audio/bgm.mp3', 30);
    expect(next.mainAudio?.[0]).toMatchObject({ dur: 30, sourceDur: 30, src: 'media/audio/bgm.mp3' });
    expect(next.background).toBe('#000');
  });

  it('非法导入被拦下并说清原因', () => {
    const p = addMainAudio(project(), 0);
    expect(() => importMainAudioSource(p, 'audio', 'media/audio/a.txt', 5)).toThrow(AudioEditError);
    expect(() => importMainAudioSource(p, 'audio', '', 5)).toThrow('音频路径不能为空');
    expect(() => importMainAudioSource(p, 'audio', 'media/audio/a.wav', Number.NaN)).toThrow('读不到有效音频时长');
    expect(() => importMainAudioSource(p, 'missing', 'media/audio/a.wav', 5)).toThrow('找不到主轨音频块');
  });

  it('音量 / 静音 / 起点时长修改，音量夹到 0..1', () => {
    const started = addClipAudio(clip({ duration: 4 }), 1);
    const patched = patchClipAudio(started, 'audio', { volume: 0.35, muted: true, at: 3, dur: 2 });
    expect(patched.audio?.[0]).toMatchObject({ volume: 0.35, muted: true, at: 3, dur: 2 });
    expect(patched.duration).toBe(5);
    const maxed = patchMainAudio(addMainAudio(project(), 0), 'audio', { volume: 9 });
    expect(maxed.mainAudio?.[0]?.volume).toBeUndefined();
  });

  it('patchClipAudio 可禁用自动延长并拒绝越界', () => {
    const started = addClipAudio(clip({ duration: 4 }), 0);
    expect(() => patchClipAudio(started, 'audio', { dur: 5 }, { autoExtend: false })).toThrow('超出片段时长');
  });
});

describe('音频删除', () => {
  it('删掉最后一个音频块时连同可选字段一起清掉', () => {
    const p = removeMainAudio(addMainAudio(project(), 0), 'audio');
    expect(p.mainAudio).toBeUndefined();
    const c = removeClipAudio(addClipAudio(clip(), 0), 'audio');
    expect(c.audio).toBeUndefined();
  });

  it('删除不存在的块报错', () => {
    expect(() => removeMainAudio(project(), 'nope')).toThrow('找不到主轨音频块');
    expect(() => removeClipAudio(clip(), 'nope')).toThrow('找不到子轨音频块');
  });
});

describe('音频拖动几何（纯函数）', () => {
  const block: CoreAudioBlock = {
    id: 'audio',
    src: 'media/audio/a.wav',
    at: 2,
    dur: 4,
    srcOffset: 1,
    sourceDur: 10,
  };
  const start = audioGeometryOf(block);

  it('整体平移不越过 0', () => {
    expect(moveAudioGeometry(start, 1.25)).toEqual({ at: 3.25, dur: 4, srcOffset: 1 });
    expect(moveAudioGeometry(start, -99)).toEqual({ at: 0, dur: 4, srcOffset: 1 });
  });

  it('左端裁切：右边界不动，srcOffset 随起点移动，不能倒回源 0 前', () => {
    const trimmed = resizeAudioGeometry(block, start, 'left', 1);
    expect(trimmed).toEqual({ at: 3, dur: 3, srcOffset: 2 });
    const back = resizeAudioGeometry(block, start, 'left', -5);
    expect(back).toEqual({ at: 1, dur: 5, srcOffset: 0 });
    const shortenMax = resizeAudioGeometry(block, start, 'left', 99);
    expect(shortenMax).toEqual({ at: 5.9, dur: 0.1, srcOffset: 4.9 });
  });

  it('右端裁切：左边界不动，最长到源音频播完', () => {
    expect(resizeAudioGeometry(block, start, 'right', 2)).toEqual({ at: 2, dur: 6, srcOffset: 1 });
    expect(resizeAudioGeometry(block, start, 'right', 99)).toEqual({ at: 2, dur: 9, srcOffset: 1 });
    expect(resizeAudioGeometry(block, start, 'right', -99)).toEqual({ at: 2, dur: 0.1, srcOffset: 1 });
  });

  it('geometryPatch 输出 at/dur/srcOffset 三键', () => {
    expect(geometryPatch({ at: 1, dur: 2, srcOffset: 0 })).toEqual({ at: 1, dur: 2, srcOffset: 0 });
  });
});

describe('patchClipDuration 保护子轨音频', () => {
  it('缩短到音频块越界时拒绝并说明是谁越界', () => {
    const started = addClipAudio(clip({ duration: 8 }), 5);
    expect(() => patchClipDuration(started, 4)).toThrow('子轨音频 "audio"');
    expect(patchClipDuration(started, 7).duration).toBe(7);
  });
});
// runtime/audio：主轨（全片秒）+ 子轨（片段内秒）的试听 / 导出共用调度纯函数。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core.ts';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import { ProjectSchema } from '../../contract/schema/project.ts';
import { voicesAtClip, voicesAtClipPreview, voicesAtFilm } from '../../runtime/audio.ts';

const block = (over: Record<string, unknown> = {}) => ({ id: 'a', src: 'media/audio/a.wav', at: 0, dur: 2, ...over });
const clip = (over: Record<string, unknown> = {}): ClipCore =>
  ClipCoreSchema.parse({ id: 'intro', duration: 4, exit: { kind: 'cut' }, instances: [], ...over });
const project = (mainAudio: Record<string, unknown>[]) =>
  ProjectSchema.parse({
    version: 1,
    id: 'p',
    title: '测试片',
    clips: [],
    output: { w: 1920, h: 1080 },
    framing: { aspect: 16 / 9, lock: true },
    prototypes: [],
    mainAudio,
  });

describe('runtime/audio · 调度纯函数', () => {
  it('voicesAtClip：只取子轨，跳过空占位，覆盖区间为 [at, at+dur)', () => {
    const c = clip({ audio: [block({ id: 'v', at: 1, dur: 2, srcOffset: 0.5, volume: 0.4 }), block({ id: 'empty', src: '' })] });
    expect(voicesAtClip(null, 1)).toEqual([]);
    expect(voicesAtClip(c, 0.99)).toEqual([]);
    expect(voicesAtClip(c, 1)).toEqual([
      { key: 'clip:v', src: 'media/audio/a.wav', sourceTime: 0.5, volume: 0.4, muted: false },
    ]);
    expect(voicesAtClip(c, 2.25)[0]?.sourceTime).toBe(1.75);
    expect(voicesAtClip(c, 3)).toEqual([]);
  });

  it('voicesAtClip：静音块仍返回 voice（由播放层处理 muted）', () => {
    const c = clip({ audio: [block({ id: 'm', at: 0, dur: 1, muted: true })] });
    expect(voicesAtClip(c, 0.5)).toEqual([
      { key: 'clip:m', src: 'media/audio/a.wav', sourceTime: 0.5, volume: 1, muted: true },
    ]);
  });

  it('voicesAtClipPreview：片段内轴混入主轨 BGM（按 clipStart 换算全片秒）+ 当前段子轨', () => {
    const p = project([block({ id: 'bgm', at: 0, dur: 20, volume: 0.5 })]);
    const c1 = clip({ id: 'c1', duration: 4, audio: [block({ id: 'v', at: 1, dur: 2 })] });
    expect(voicesAtClipPreview(p, c1, 10, 0.5)).toEqual([
      { key: 'main:bgm', src: 'media/audio/a.wav', sourceTime: 10.5, volume: 0.5, muted: false },
    ]);
    expect(voicesAtClipPreview(p, c1, 10, 2)).toEqual([
      { key: 'main:bgm', src: 'media/audio/a.wav', sourceTime: 12, volume: 0.5, muted: false },
      { key: 'clip:v', src: 'media/audio/a.wav', sourceTime: 1, volume: 1, muted: false },
    ]);
    expect(voicesAtClipPreview(p, null, 10, 22)).toEqual([]);
  });

  it('voicesAtFilm：主轨按全局秒，子轨按片段起点换算片段内秒，key 不撞车', () => {
    const p = project([block({ id: 'bgm', at: 0.5, dur: 10 })]);
    const first = clip({ id: 'c1', duration: 4, audio: [block({ id: 'v', at: 1, dur: 2 })] });
    const second = clip({ id: 'c2', duration: 3, audio: [block({ id: 'v', at: 0, dur: 1 })] });
    expect(voicesAtFilm(p, [first, second], 0.25).map((v) => v.key)).toEqual([]);
    expect(voicesAtFilm(p, [first, second], 0.5).map((v) => v.key)).toEqual(['main:bgm']);
    expect(voicesAtFilm(p, [first, second], 2)).toEqual([
      { key: 'main:bgm', src: 'media/audio/a.wav', sourceTime: 1.5, volume: 1, muted: false },
      { key: 'clip:c1:v', src: 'media/audio/a.wav', sourceTime: 1, volume: 1, muted: false },
    ]);
    expect(voicesAtFilm(p, [first, second], 4.5)).toEqual([
      { key: 'main:bgm', src: 'media/audio/a.wav', sourceTime: 4, volume: 1, muted: false },
      { key: 'clip:c2:v', src: 'media/audio/a.wav', sourceTime: 0.5, volume: 1, muted: false },
    ]);
  });
});
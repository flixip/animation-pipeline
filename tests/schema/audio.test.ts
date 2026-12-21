// 音频契约：主轨挂 Project、子轨挂 ClipCore；空串占位合法，真实路径必须是工程内音频文件。
import { describe, expect, it } from 'vitest';
import { AudioSrcSchema, CoreAudioBlockSchema } from '../../contract/schema/audio';
import { ClipCoreSchema } from '../../contract/schema/clip-core';
import { ProjectSchema } from '../../contract/schema/project';

const clip = (over: Record<string, unknown> = {}) => ({
  id: 'intro',
  duration: 4,
  exit: { kind: 'cut' },
  instances: [],
  ...over,
});

const project = (over: Record<string, unknown> = {}) => ({
  version: 1,
  id: 'demo',
  title: 'Demo',
  clips: [],
  output: { w: 1920, h: 1080 },
  framing: { aspect: 16 / 9, lock: true },
  prototypes: [],
  ...over,
});

const block = (over: Record<string, unknown> = {}) => ({
  id: 'audio',
  src: '',
  at: 0,
  dur: 2,
  ...over,
});

describe('AudioSrcSchema', () => {
  it('允许空串占位与受支持的工程内音频路径', () => {
    expect(AudioSrcSchema.safeParse('').success).toBe(true);
    expect(AudioSrcSchema.safeParse('media/audio/voice.wav').success).toBe(true);
    expect(AudioSrcSchema.safeParse('media/audio/BGM.MP3').success).toBe(true);
    expect(AudioSrcSchema.safeParse('audio-samples/demo.flac').success).toBe(true);
  });

  it('拒绝绝对路径、越界路径与非音频扩展名', () => {
    expect(AudioSrcSchema.safeParse('/tmp/a.wav').success).toBe(false);
    expect(AudioSrcSchema.safeParse('C:\\a.wav').success).toBe(false);
    expect(AudioSrcSchema.safeParse('../a.wav').success).toBe(false);
    expect(AudioSrcSchema.safeParse('media/audio/a.txt').success).toBe(false);
    expect(AudioSrcSchema.safeParse('media/audio/a').success).toBe(false);
  });
});

describe('CoreAudioBlockSchema', () => {
  it('空占位与完整字段都合法', () => {
    expect(CoreAudioBlockSchema.parse(block())).toMatchObject({ src: '', at: 0, dur: 2 });
    expect(
      CoreAudioBlockSchema.parse(
        block({ src: 'media/audio/a.wav', srcOffset: 1, volume: 0.5, muted: true, sourceDur: 10 }),
      ),
    ).toMatchObject({ srcOffset: 1, volume: 0.5, muted: true, sourceDur: 10 });
  });

  it('拒绝非法音量、非正时长、未知字段、偏移超过源时长', () => {
    expect(CoreAudioBlockSchema.safeParse(block({ dur: 0 })).success).toBe(false);
    expect(CoreAudioBlockSchema.safeParse(block({ at: -1 })).success).toBe(false);
    expect(CoreAudioBlockSchema.safeParse(block({ volume: 1.2 })).success).toBe(false);
    expect(CoreAudioBlockSchema.safeParse(block({ volume: -0.1 })).success).toBe(false);
    expect(CoreAudioBlockSchema.safeParse(block({ extra: 1 })).success).toBe(false);
    expect(
      CoreAudioBlockSchema.safeParse(block({ src: 'media/audio/a.wav', sourceDur: 5, srcOffset: 5 })).success,
    ).toBe(false);
  });
});

describe('ClipCoreSchema.audio（子轨）', () => {
  it('允许片段内音频块；end 不得超过 clip.duration', () => {
    expect(ClipCoreSchema.safeParse(clip({ duration: 4, audio: [block({ at: 1, dur: 3 })] })).success).toBe(true);
    expect(ClipCoreSchema.safeParse(clip({ duration: 4, audio: [block({ at: 2, dur: 2.5 })] })).success).toBe(false);
  });

  it('拒绝重复音频 id', () => {
    const parsed = ClipCoreSchema.safeParse(clip({ audio: [block(), block()] }));
    expect(parsed.success).toBe(false);
  });
});

describe('ProjectSchema.mainAudio（主轨）', () => {
  it('允许全片全局秒的主轨音频块；不限制在 clip 总长内', () => {
    const parsed = ProjectSchema.parse(project({ mainAudio: [block({ at: 0, dur: 30, src: 'media/audio/bgm.mp3', sourceDur: 30 })] }));
    expect(parsed.mainAudio?.[0]?.dur).toBe(30);
  });

  it('拒绝重复主轨音频 id', () => {
    expect(ProjectSchema.safeParse(project({ mainAudio: [block(), block({ at: 2 })] })).success).toBe(false);
  });
});
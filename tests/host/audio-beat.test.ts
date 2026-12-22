// 音频与拍点：拖动吸附半径、一键对拍容差 / ids 过滤 / 子轨越界延长。
import { describe, expect, it } from 'vitest';
import type { CoreAudioBlock } from '../../contract/schema/audio.ts';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import {
  AUDIO_ALIGN_TOLERANCE,
  alignAudioStarts,
  alignClipAudioToBeats,
  alignMainAudioToBeats,
  snapAudioStart,
} from '../../host/clip/audio-beat.ts';

const block = (id: string, at: number, dur = 2): CoreAudioBlock => ({ id, src: 'media/audio/a.wav', at, dur, sourceDur: 10 });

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

describe('音频拖动吸附拍点', () => {
  it('6px 内吸到最近拍点，超出返回 null', () => {
    expect(snapAudioStart(1.02, [0, 1], 100)).toBe(1);
    expect(snapAudioStart(1.0 + 5.9 / 100, [0, 1], 100)).toBe(1);
    expect(snapAudioStart(1.0 + 6.1 / 100, [0, 1], 100)).toBeNull();
  });

  it('没有拍点 / pps 非法不强吸', () => {
    expect(snapAudioStart(1, [], 100)).toBeNull();
    expect(snapAudioStart(1, [1], 0)).toBeNull();
  });
});

describe('音频一键对拍', () => {
  it('0.5s 内对齐最近拍点，超出保持不动', () => {
    const res = alignAudioStarts(
      [block('a', 1.2), block('b', 2.9), block('c', 5.6)],
      [1, 3, 5],
    );
    expect(res.changed).toBe(true);
    expect(res.moved).toBe(2);
    expect(res.blocks.map((item) => item.at)).toEqual([1, 3, 5.6]);
    expect(res.blocks[0]?.dur).toBe(2);
    expect(res.blocks[1]?.sourceDur).toBe(10);
  });

  it('默认容差 0.5s，可传自定义 tolerance 与 ids', () => {
    expect(AUDIO_ALIGN_TOLERANCE).toBe(0.5);
    const blocks = [block('a', 1.4), block('b', 2.2)];
    const strict = alignAudioStarts(blocks, [1, 3], { ids: ['b'], tolerance: 2 });
    expect(strict.moved).toBe(1);
    expect(strict.blocks.map((item) => item.at)).toEqual([1.4, 3]);
    const none = alignAudioStarts(blocks, [1, 3], { tolerance: 0.1 });
    expect(none.changed).toBe(false);
    expect(none.moved).toBe(0);
    expect(none.blocks).not.toBe(blocks);
  });

  it('主轨对拍只改 mainAudio 起点，不动其他工程字段', () => {
    const base = project({ background: '#000', mainAudio: [block('bgm', 0.3), block('sfx', 0.9)] });
    const res = alignMainAudioToBeats(base, [0, 1]);
    expect(res.changed).toBe(true);
    expect(res.moved).toBe(2);
    expect(res.project.mainAudio?.map((item) => item.at)).toEqual([0, 1]);
    expect(res.project.background).toBe('#000');
    expect(res.project.mainAudio?.[0]?.dur).toBe(2);
  });

  it('子轨对拍：块尾被推过片尾自动延长 clip.duration，不缩短原时长', () => {
    const base = clip({ duration: 4, audio: [block('voice', 0.4, 3.7)] });
    const res = alignClipAudioToBeats(base, [0.5]);
    expect(res.changed).toBe(true);
    expect(res.clip.audio?.[0]?.at).toBe(0.5);
    expect(res.clip.duration).toBe(4.2);
    const earlier = alignClipAudioToBeats(clip({ duration: 6, audio: [block('voice', 1.3, 1)] }), [1]);
    expect(earlier.clip.duration).toBe(6);
  });

  it('已对齐时 changed=false 且原对象返回', () => {
    const base = clip({ duration: 4, audio: [block('voice', 1, 1)] });
    const res = alignClipAudioToBeats(base, [1]);
    expect(res.changed).toBe(false);
    expect(res.moved).toBe(0);
    expect(res.clip).toBe(base);
  });
});
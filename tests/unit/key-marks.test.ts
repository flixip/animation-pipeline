// 统一帧标记：一帧 = 某一时刻实例完整状态；动作起止、手动属性键、基础/骨姿态键都是同一种普通帧。
// 全局每个唯一时刻只有一颗同样的菱形；动作块内 30fps 中间采样不单独成为帧。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core';
import { globalKeyMarks } from '../../contract/key-marks';

const clip = ClipCoreSchema.parse({
  id: 'intro',
  duration: 5,
  exit: { kind: 'cut' },
  instances: [
    {
      id: 'cube',
      proto: 'cube-pilot',
      existence: { at: 0, dur: 5 },
      placement: { x: 0, y: 0, rot: 0, scale: 1 },
      motion: {
        base: {
          x: [
            { t: 0, v: 0 },
            { t: 2, v: 50 },
          ],
        },
        bones: {
          arm: [
            { t: 0, v: 0 },
            { t: 3, v: 30 },
          ],
        },
      },
      propTracks: {
        yaw: [
          { t: 1, v: 0 },
          { t: 1.5, v: 45 },
          { t: 2, v: 90 },
        ],
        pitch: [{ t: 4, v: 20 }],
      },
      actionBlocks: [
        { id: 'act-1', actionId: 'turn', label: '翻转', at: 1, dur: 1, writes: ['yaw'] },
      ],
    },
  ],
});
const cube = clip.instances[0]!;

describe('globalKeyMarks · 每个唯一时刻只有一颗普通帧菱形', () => {
  it('基础/骨姿态/动作起止/块外手动属性键去重后按时间排序，不再区分 kind', () => {
    const marks = globalKeyMarks(cube);
    expect(marks.map((mark) => mark.t)).toEqual([0, 1, 2, 3, 4]);
    expect(marks.every((mark) => Object.keys(mark).length === 1)).toBe(true);
  });

  it('共享时刻只出现一次', () => {
    const times = globalKeyMarks(cube).map((mark) => mark.t);
    expect(new Set(times).size).toBe(times.length);
    expect(times.filter((t) => Math.abs(t - 0) < 1e-6)).toHaveLength(1);
  });

  it('动作块内中间烘焙键 1.5s 不生成全局帧；块外手动 pitch 键 4s 保留', () => {
    const times = globalKeyMarks(cube).map((mark) => mark.t);
    expect(times).not.toContain(1.5);
    expect(times).toContain(4);
  });
});
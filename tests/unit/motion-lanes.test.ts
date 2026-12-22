// 基础 / 骨姿态两条运动线是同一套全局帧（基础 + 骨 + 动作起止 + 手动属性键）的投影：
// 两条线都共享 coreKeyTimes 的帧时刻，各自只判断相邻帧之间自己的通道有没有在动。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core';
import { baseMotionLane, boneMotionLane } from '../../contract/motion-lanes';

const clip = ClipCoreSchema.parse({
  id: 'intro',
  duration: 5,
  exit: { kind: 'cut' },
  instances: [
    {
      id: 'arm',
      proto: 'arm',
      existence: { at: 0, dur: 5 },
      placement: { x: 0, y: 0, rot: 0, scale: 1 },
      motion: {
        base: {
          x: [
            { t: 0, v: 100 },
            { t: 2, v: 300 },
          ],
          rot: [
            { t: 0, v: 0 },
            { t: 3, v: 45 },
          ],
        },
        bones: {
          arm: [
            { t: 0, v: 0, ease: 'hold' },
            { t: 4, v: 30 },
          ],
          fore: [
            { t: 1, v: 10 },
            { t: 4, v: 20 },
          ],
        },
      },
    },
  ],
});

describe('motion lanes · 三条线共用同一套全局帧', () => {
  const arm = clip.instances[0]!;

  it('基础线共享全局帧时刻 [0,1,2,3,4]，只在自身通道变化的区间成段', () => {
    expect(baseMotionLane(arm).times).toEqual([0, 1, 2, 3, 4]);
    expect(baseMotionLane(arm).segments.map((s) => [s.from, s.to])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
  });

  it('骨姿态线共享同一套全局帧，只画出自己通道变化的段', () => {
    expect(boneMotionLane(arm).times).toEqual([0, 1, 2, 3, 4]);
    expect(boneMotionLane(arm).segments.map((s) => [s.from, s.to])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
    ]);
    expect(boneMotionLane(arm).segments.map((s) => s.hold)).toEqual([true, false, false, false]);
  });

  it('保持 ease 只影响该段虚线，不改帧集合', () => {
    const holdOnly = ClipCoreSchema.parse({
      ...clip,
      instances: [
        {
          ...arm,
          motion: {
            base: arm.motion!.base,
            bones: {
              arm: [
                { t: 0, v: 0, ease: 'hold' },
                { t: 4, v: 30 },
              ],
            },
          },
        },
      ],
    }).instances[0]!;
    expect(boneMotionLane(holdOnly).times).toEqual([0, 2, 3, 4]);
    expect(boneMotionLane(holdOnly).segments[0]?.hold).toBe(true);
  });
});
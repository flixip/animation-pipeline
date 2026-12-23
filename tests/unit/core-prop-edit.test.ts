// 剪辑区程序化属性自动落帧与动作烘焙纯函数（core-prop-edit）。
// 口径：propTracks 关键帧为唯一真相，actionBlocks 只是分组；起止帧统一走 core-frames。
import { describe, expect, it } from 'vitest';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { ActionWrap } from '../../contract/types.ts';
import { CoreEditError, patchCoreExistence } from '../../host/app/core-edit.ts';
import {
  actionFrameCount,
  bakeCoreAction,
  writeCorePropKey,
} from '../../host/app/core-prop-edit.ts';
import { evaluateInstanceProps } from '../../runtime/core-eval.ts';

const ease = (t: number): number => 0.5 - 0.5 * Math.cos(Math.PI * t);
const turn: ActionWrap = {
  id: 'turn',
  label: '翻转 90°',
  dur: 2,
  lockDur: false,
  writes: ['yaw', 'pitch'],
  expr: (t, base) => ({
    yaw: (base.yaw ?? 0) + 90 * ease(t),
    pitch: (base.pitch ?? 26) + 18 * Math.sin(Math.PI * t),
  }),
};
const yawOnly: ActionWrap = {
  id: 'yaw-only',
  label: '只偏航',
  dur: 2,
  lockDur: false,
  writes: ['yaw'],
  expr: (t, base) => ({ yaw: (base.yaw ?? 0) + 30 * t }),
};
const pitchOnly: ActionWrap = {
  id: 'pitch-only',
  label: '只俯仰',
  dur: 1,
  lockDur: false,
  writes: ['pitch'],
  expr: (t, base) => ({ pitch: (base.pitch ?? 26) + 10 * t }),
};

const clipOf = (): ClipCore => ({
  id: 'intro',
  duration: 6,
  exit: { kind: 'cut' },
  instances: [
    {
      id: 'cube',
      proto: 'cube-pilot',
      props: { yaw: 0, pitch: 26 },
      existence: { at: 1, dur: 5 },
      placement: { x: 0, y: 0, rot: 0, scale: 1 },
    },
  ],
});

const instOf = (clip: ClipCore) => clip.instances[0]!;

describe('属性自动落帧 · writeCorePropKey', () => {
  it('首次在非零时刻改属性：补 t=0 锚点，中间时刻线性过渡', () => {
    const next = writeCorePropKey(clipOf(), 'cube', 1, 'yaw', 40);
    expect(instOf(next).propTracks?.yaw).toEqual([
      { t: 0, v: 0 },
      { t: 1, v: 40 },
    ]);
    expect(evaluateInstanceProps(instOf(next), 0.5)).toEqual({ yaw: 20, pitch: 26 });
  });

  it('同一时刻再改是覆盖关键帧，不在同刻叠两帧', () => {
    const once = writeCorePropKey(clipOf(), 'cube', 1, 'yaw', 40);
    const twice = writeCorePropKey(once, 'cube', 1, 'yaw', 55);
    expect(instOf(twice).propTracks?.yaw).toEqual([
      { t: 0, v: 0 },
      { t: 1, v: 55 },
    ]);
  });

  it('首次写入且实例尚无 props 时：用素材声明的默认值补锚点 / 烘焙底值', () => {
    const bare = clipOf();
    const inst = instOf(bare);
    delete (inst as { props?: unknown }).props;
    const defaults = { yaw: 0, pitch: 26 };
    const keyed = writeCorePropKey(bare, 'cube', 1, 'yaw', 60, defaults);
    expect(instOf(keyed).propTracks?.yaw).toEqual([
      { t: 0, v: 0 },
      { t: 1, v: 60 },
    ]);
    const baked = bakeCoreAction(bare, 'cube', turn, 0.5, 30, 2, defaults);
    const pitch = instOf(baked).propTracks?.pitch ?? [];
    expect(pitch[0]).toEqual({ t: 0.5, v: 26 });
    expect(pitch[30]).toEqual({ t: 1.5, v: 44 });
    expect(pitch.at(-1)).toEqual({ t: 2.5, v: 26 });
  });

  it('超出存在区间 / 非有限数直接拒', () => {
    expect(() => writeCorePropKey(clipOf(), 'cube', 6, 'yaw', 10)).toThrow(CoreEditError);
    expect(() => writeCorePropKey(clipOf(), 'cube', 1, 'yaw', Number.NaN)).toThrow(/有限数/);
  });
});

describe('动作烘焙进 propTracks · bakeCoreAction', () => {
  it('从播放头铺 61 帧（2s@30fps），首尾对应当前值与终值，不污染未写属性', () => {
    const next = bakeCoreAction(clipOf(), 'cube', turn, 0.5, 30, 2);
    const yaw = instOf(next).propTracks?.yaw ?? [];
    expect(yaw).toHaveLength(61);
    expect(yaw[0]).toEqual({ t: 0.5, v: 0 });
    expect(yaw.at(-1)).toEqual({ t: 2.5, v: 90 });
    expect(instOf(next).propTracks?.pitch?.at(-1)).toEqual({ t: 2.5, v: 26 });
    expect(instOf(next).props).toEqual({ yaw: 0, pitch: 26 });
    expect(evaluateInstanceProps(instOf(next), 1.5).yaw).toBe(45);
  });

  it('区间内旧键被覆盖为烘焙键、区间外（含末尾之后）旧键保留', () => {
    const inside = writeCorePropKey(clipOf(), 'cube', 0.75, 'yaw', 10);
    const seeded = writeCorePropKey(inside, 'cube', 3.5, 'yaw', 99);
    const next = bakeCoreAction(seeded, 'cube', turn, 0.5, 30, 2);
    const yaw = instOf(next).propTracks?.yaw ?? [];
    const times = yaw.map((key) => key.t);
    expect(times).not.toContain(0.75);
    expect(times).toContain(0);
    expect(times).toContain(0.5);
    expect(times).toContain(2.5);
    expect(yaw.find((key) => key.t === 0.75)).toBeUndefined();
    expect(yaw.find((key) => key.t === 1.5)?.v).not.toBe(10);
    expect(yaw.find((key) => key.t === 3.5)?.v).toBe(99);
  });

  it('超出存在区间时未锁帧自动缩到剩余时长；动作定义锁时长则拒绝；锁时长的动作走 frameLocks', () => {
    const shrunk = bakeCoreAction(clipOf(), 'cube', turn, 4, 30, 2);
    const cube = instOf(shrunk);
    expect(cube.actionBlocks?.[0]).toMatchObject({ at: 4, dur: 1 });
    expect(cube.propTracks?.yaw?.find((key) => key.t === 4)?.v).toBe(0);
    expect(cube.propTracks?.yaw?.at(-1)).toEqual({ t: 5, v: 90 });
    const locked = { ...turn, lockDur: true };
    expect(() => bakeCoreAction(clipOf(), 'cube', locked, 4, 30, 2)).toThrow(/超出实例存在区间.*锁定/);
    const bakedLocked = bakeCoreAction(clipOf(), 'cube', locked, 0.5, 30, 2);
    expect(instOf(bakedLocked).frameLocks).toEqual([{ a: 0.5, b: 2.5 }]);
    expect(instOf(bakedLocked).actionBlocks?.[0]).not.toHaveProperty('lockDur');
    expect(actionFrameCount(2, 30)).toBe(61);
    expect(actionFrameCount(4, 30)).toBe(121);
    expect(actionFrameCount(0, 30)).toBe(0);
  });

  it('添加时勾选锁定关键帧：落 frameLocks，超出时拒绝自动缩帧', () => {
    const baked = bakeCoreAction(clipOf(), 'cube', turn, 0.5, 30, 2, undefined, undefined, true);
    expect(instOf(baked).frameLocks).toEqual([{ a: 0.5, b: 2.5 }]);
    expect(instOf(baked).actionBlocks?.[0]).not.toHaveProperty('lockDur');
    expect(() => bakeCoreAction(clipOf(), 'cube', turn, 4, 30, 2, undefined, undefined, true))
      .toThrow(/超出实例存在区间.*锁定/);
  });

  it('烘焙只登记分组手柄（无 base），重复烘焙同位置更新同一块并覆写区间键', () => {
    const next = bakeCoreAction(clipOf(), 'cube', turn, 0.5, 30, 2);
    const blocks = instOf(next).actionBlocks ?? [];
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      id: 'act-1',
      actionId: 'turn',
      label: '翻转 90°',
      at: 0.5,
      dur: 2,
      writes: ['yaw', 'pitch'],
    });
    expect(blocks[0]?.base).toBeUndefined();
    const again = bakeCoreAction(next, 'cube', turn, 0.5, 30, 1);
    expect(instOf(again).actionBlocks).toHaveLength(1);
    expect(instOf(again).actionBlocks?.[0]).toMatchObject({ id: 'act-1', dur: 1 });
    expect(instOf(again).propTracks?.yaw).toHaveLength(31);
  });

  it('动作后任意时刻改属性：只是新增普通关键帧，动作块与末帧保持，中间自然过渡', () => {
    const baked = bakeCoreAction(clipOf(), 'cube', turn, 0.5, 30, 2);
    const later = writeCorePropKey(baked, 'cube', 3, 'yaw', 120);
    const block = instOf(later).actionBlocks?.[0];
    expect(block).toMatchObject({ id: 'act-1', at: 0.5, dur: 2 });
    const yaw = instOf(later).propTracks?.yaw ?? [];
    expect(yaw.find((key) => key.t === 2.5)?.v).toBe(90);
    expect(yaw.find((key) => key.t === 3)).toEqual({ t: 3, v: 120 });
    expect(yaw.at(-1)).toEqual({ t: 3, v: 120 });
    expect(evaluateInstanceProps(instOf(later), 2.75).yaw).toBeCloseTo(105, 3);
  });

  it('同位置重新烘焙同一动作：区间内旧键被覆盖、区间外手动键保留', () => {
    const baked = bakeCoreAction(clipOf(), 'cube', turn, 0.5, 30, 2);
    const seeded = writeCorePropKey(baked, 'cube', 3.5, 'yaw', 99);
    const again = bakeCoreAction(seeded, 'cube', turn, 0.5, 30, 2);
    const yaw = instOf(again).propTracks?.yaw ?? [];
    expect(yaw).toHaveLength(62);
    expect(yaw.at(-1)).toEqual({ t: 3.5, v: 99 });
    expect(instOf(again).actionBlocks).toHaveLength(1);
  });

  it('同实例写入属性有交集的动作块不允许时间重叠；写不同属性可重叠', () => {
    const first = bakeCoreAction(clipOf(), 'cube', yawOnly, 0.5, 30, 2);
    const both = bakeCoreAction(first, 'cube', pitchOnly, 1, 30, 1);
    expect(instOf(both).actionBlocks?.map((block) => block.id)).toEqual(['act-1', 'act-2']);
    expect(instOf(both).propTracks?.yaw).toHaveLength(61);
    // pitch 有 31 个烘焙采样 + 第一段动作起止帧（0.5 / 2.5）的全状态快照键
    const pitchTimes = (instOf(both).propTracks?.pitch ?? []).map((key) => key.t);
    expect(pitchTimes).toHaveLength(33);
    expect(pitchTimes).toContain(0.5);
    expect(pitchTimes).toContain(2.5);
    expect(() =>
      bakeCoreAction(first, 'cube', { ...yawOnly, id: 'yaw-two', label: '另一段偏航' }, 1, 30, 1),
    ).toThrow(/已经写了 yaw/);
  });

  it('缩短存在时长不能把动作块挤出存在区间', () => {
    const baked = bakeCoreAction(clipOf(), 'cube', turn, 0.5, 30, 2);
    expect(() => patchCoreExistence(baked, 'cube', { dur: 2 })).toThrow(/动作块/);
  });
});


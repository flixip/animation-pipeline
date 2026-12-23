// 属性动作带布局：propTracks 关键帧是真相，动作块只是分组；同属性互斥，不同属性可同时在多条带。
import { describe, expect, it } from 'vitest';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { ActionWrap } from '../../contract/types.ts';
import { layoutPropActionLanes } from '../../contract/prop-lanes.ts';
import { bakeCoreAction, writeCorePropKey } from '../../host/app/core-prop-edit.ts';

const clipOf = (): ClipCore => ({
  id: 'intro',
  duration: 6,
  exit: { kind: 'cut' },
  instances: [{
    id: 'cube',
    proto: 'cube-pilot',
    props: { yaw: 0, pitch: 26 },
    existence: { at: 0, dur: 5 },
    placement: { x: 0, y: 0, rot: 0, scale: 1 },
  }],
});
const instOf = (clip: ClipCore) => clip.instances[0]!;
const yawAct: ActionWrap = {
  id: 'yaw-act', label: '偏航', dur: 2, lockDur: false, writes: ['yaw'],
  expr: (t, base) => ({ yaw: (base.yaw ?? 0) + 20 * t }),
};
const pitchAct: ActionWrap = {
  id: 'pitch-act', label: '俯仰', dur: 1, lockDur: false, writes: ['pitch'],
  expr: (t, base) => ({ pitch: (base.pitch ?? 26) + 10 * t }),
};

describe('layoutPropActionLanes', () => {
  it('没有 propTracks 也没有动作块：返回空', () => {
    expect(layoutPropActionLanes(instOf(clipOf()))).toEqual([]);
  });

  it('只有手动属性关键帧没有动作块：仍给一条 props 带，并算并集时刻与过渡段', () => {
    let clip = writeCorePropKey(clipOf(), 'cube', 0.5, 'yaw', 10);
    clip = writeCorePropKey(clip, 'cube', 1.5, 'yaw', 40);
    clip = writeCorePropKey(clip, 'cube', 2.5, 'yaw', 40);
    const lanes = layoutPropActionLanes(instOf(clip));
    expect(lanes).toHaveLength(1);
    expect(lanes[0]?.blocks).toEqual([]);
    expect(lanes[0]?.props).toEqual(['yaw']);
    expect(lanes[0]?.times).toEqual([0, 0.5, 1.5, 2.5]);
    expect(lanes[0]?.segments).toEqual([[0, 1.5]]);
    expect(lanes[0]?.dots).toEqual([0, 0.5, 1.5]);
  });

  it('写不同属性的重叠动作排到两条并行动作带', () => {
    let clip = bakeCoreAction(clipOf(), 'cube', yawAct, 0.5, 30, 2);
    clip = bakeCoreAction(clip, 'cube', pitchAct, 1, 30, 1);
    const lanes = layoutPropActionLanes(instOf(clip));
    expect(lanes).toHaveLength(2);
    expect(lanes[0]?.blocks.map((block) => block.id)).toEqual(['act-1']);
    expect(lanes[1]?.blocks.map((block) => block.id)).toEqual(['act-2']);
    expect(lanes[0]?.props).toEqual(['yaw']);
    expect(lanes[1]?.props).toEqual(['pitch']);
    expect(lanes[0]?.times).toHaveLength(61);
    // pitch：31 个烘焙帧 + 前一段动作 0.5 / 2.5 两个全状态快照帧
    expect(lanes[1]?.times).toHaveLength(33);
  });

  it('同属性错开时间的动作优先排回同一条带；首尾相接也可同带', () => {
    let clip = bakeCoreAction(clipOf(), 'cube', yawAct, 0.5, 30, 2);
    clip = bakeCoreAction(clip, 'cube', { ...yawAct, id: 'yaw-2', label: '偏航2' }, 2.5, 30, 1);
    const lanes = layoutPropActionLanes(instOf(clip));
    expect(lanes).toHaveLength(1);
    expect(lanes[0]?.blocks.map((block) => block.at)).toEqual([0.5, 2.5]);
    expect(lanes[0]?.times).toContain(2.5);
  });

  it('动作后追加的手动关键帧归入同属性所在带，时间并集和连线段覆盖它', () => {
    let clip = bakeCoreAction(clipOf(), 'cube', yawAct, 0.5, 30, 2);
    clip = writeCorePropKey(clip, 'cube', 3.5, 'yaw', 100);
    const lanes = layoutPropActionLanes(instOf(clip));
    expect(lanes).toHaveLength(1);
    expect(lanes[0]?.times.at(-1)).toBe(3.5);
    expect(lanes[0]?.segments).toEqual([[0.5, 3.5]]);
    expect(lanes[0]?.dots).toEqual([0.5, 2.5, 3.5]);
  });

  it('动作尾段值恒定但烘焙键提前停住：金线仍对齐动作起止帧，块首尾都有圆点', () => {
    let clip = bakeCoreAction(clipOf(), 'cube', yawAct, 0.5, 30, 1);
    clip = writeCorePropKey(clip, 'cube', 2, 'yaw', 0);
    const tailAct: ActionWrap = {
      id: 'yaw-tail', label: '尾段静止', dur: 1, lockDur: false, writes: ['yaw'],
      expr: (t, base) => ({ yaw: (base.yaw ?? 0) + 10 * Math.min(t, 0.5) }),
    };
    clip = bakeCoreAction(clip, 'cube', tailAct, 2, 30, 1);
    const lanes = layoutPropActionLanes(instOf(clip));
    expect(lanes).toHaveLength(1);
    expect(lanes[0]?.blocks.map((block) => [block.at, block.at + block.dur])).toEqual([[0.5, 1.5], [2, 3]]);
    expect(lanes[0]?.segments).toEqual([[0.5, 3]]);
    expect(lanes[0]?.dots).toEqual([0.5, 1.5, 2, 3]);
  });

  it('不同属性时间错开的动作可复用同一带，props 与时间并集合并', () => {
    let clip = bakeCoreAction(clipOf(), 'cube', yawAct, 0.5, 30, 1);
    clip = bakeCoreAction(clip, 'cube', pitchAct, 1.5, 30, 1);
    const lanes = layoutPropActionLanes(instOf(clip));
    expect(lanes).toHaveLength(1);
    expect(lanes[0]?.blocks.map((block) => block.id)).toEqual(['act-1', 'act-2']);
    expect(lanes[0]?.props).toEqual(['pitch', 'yaw']);
    expect(lanes[0]?.times).toContain(0.5);
    expect(lanes[0]?.times).toContain(1.5);
    expect(lanes[0]?.times).toContain(2.5);
  });
});
// CLIPLAB 程序化实例通用操作的数据层：读契约快照、按局部时刻写属性关键帧、烘焙动作。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core.ts';
import type { ActionWrap } from '../../contract/types.ts';
import { createCode } from '../../runtime/interpreters/code.ts';
import { evaluateInstanceProps } from '../../runtime/core-eval.ts';
import { buildProcSnapshot, checkedActionBake, checkedPropWrite } from '../../host/clip/lab/clip-lab-proc.ts';

const properties = {
  yaw: { label: '偏航', type: 'number', continuous: true, default: 0, min: -60, max: 60, step: 1, writable: true, exposed: true },
  glow: { label: '辉光', type: 'number', continuous: true, default: 0.5, min: 0, max: 1, step: 0.01, writable: true, exposed: true },
  hidden: { label: '内部量', type: 'number', continuous: true, default: 1, min: 0, max: 2, writable: true, exposed: false },
};

const turnAction: ActionWrap = {
  id: 'turn',
  label: '转动',
  dur: 1,
  lockDur: false,
  writes: ['yaw'],
  expr: (t, base) => ({ yaw: (base.yaw ?? 0) + 30 * t }),
};

const proto = { kind: 'probe', title: '探针', engine: 'code', file: 'prototypes/probe/code.js' } as const;
const material = createCode(proto as never, { draw() {}, properties, actions: [turnAction] } as never);

const clip = ClipCoreSchema.parse({
  id: 'probe-clip',
  duration: 4,
  exit: { kind: 'cut' },
  instances: [{
    id: 'probe-inst',
    proto: 'probe',
    existence: { at: 0.5, dur: 3 },
    placement: { x: 960, y: 540, rot: 0, scale: 1 },
  }],
});
const instance = clip.instances[0]!;

describe('CLIPLAB 程序化实例快照与编辑', () => {
  it('快照按 clip 绝对时间换局部秒，读属性默认值与动作契约', () => {
    const snap = buildProcSnapshot(clip, instance, material, proto as never, 1.0);
    expect(snap.inside).toBe(true);
    expect(snap.localT).toBe(0.5);
    expect(snap.values).toEqual({ yaw: 0, glow: 0.5, hidden: 1 });
    expect(snap.propertyOrder).toEqual(['yaw', 'glow', 'hidden']);
    expect(snap.actions).toMatchObject([{ id: 'turn', label: '转动', dur: 1, source: 'intrinsic', writes: ['yaw'] }]);
    const outside = buildProcSnapshot(clip, instance, material, proto as never, 0);
    expect(outside.inside).toBe(false);
    expect(outside.localT).toBe(0);
  });

  it('写属性走 clamp，未 exposed 的属性拒绝，且写后快照读数同步变化', () => {
    const next = checkedPropWrite(clip, instance, material, 'yaw', 100, 0.5);
    expect(next.instances[0]!.propTracks?.yaw?.find((key) => Math.abs(key.t - 0.5) < 1e-6)?.v).toBe(60);
    expect(evaluateInstanceProps(next.instances[0]!, 0.5).yaw).toBe(60);
    expect(() => checkedPropWrite(clip, instance, material, 'hidden', 1, 0.5)).toThrow(/exposed/);
    expect(() => checkedPropWrite(clip, instance, material, 'missing', 1, 0.5)).toThrow(/没有属性/);
  });

  it('烘焙动作 id 校验、自动补齐全状态帧并记 actionBlock，写后属性值随动作变化', () => {
    const base = checkedPropWrite(clip, instance, material, 'yaw', 10, 0);
    const baked = checkedActionBake(base, base.instances[0]!, material, 'turn', 0.5, 30, {});
    const blocks = baked.instances[0]!.actionBlocks ?? [];
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ actionId: 'turn', at: 0.5, dur: 1, writes: ['yaw'] });
    expect(evaluateInstanceProps(baked.instances[0]!, 1.0).yaw).toBe(25);
    expect(evaluateInstanceProps(baked.instances[0]!, 1.5).yaw).toBe(40);
    expect(() => checkedActionBake(base, base.instances[0]!, material, 'nope', 0.5, 30, {})).toThrow(/没有动作/);
  });
});
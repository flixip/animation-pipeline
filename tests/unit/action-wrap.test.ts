// 程序化实例控制面纯函数：默认值、拖拽、动作烘焙 / 采样，剪辑属性轨求值。
import { describe, expect, it } from 'vitest';
import type { ActionWrap, PropertyDefs } from '../../contract/types.ts';
import { ClipCoreSchema } from '../../contract/schema/clip-core.ts';
import { evaluateCoreInstance, evaluateInstanceProps } from '../../runtime/core-eval.ts';
import {
  applyDragBinding,
  bakeAction,
  evalAction,
  resolvePropertyDefaults,
  sampleActionTracks,
} from '../../runtime/action-wrap.ts';

const properties: PropertyDefs = {
  yaw: { id: 'yaw', label: '偏航', type: 'number', continuous: true, default: 0, min: -180, max: 180, exposed: true, writable: true },
  pitch: { id: 'pitch', label: '俯仰', type: 'number', continuous: true, default: 26, min: 0, max: 70, exposed: true, writable: true },
};

const ease = (t: number): number => 0.5 - 0.5 * Math.cos(Math.PI * t);
const turn: ActionWrap = {
  id: 'turn',
  label: '转 90°',
  dur: 2,
  lockDur: false,
  writes: ['yaw', 'pitch'],
  expr: (t, base) => ({ yaw: (base.yaw ?? 0) + 90 * ease(t), pitch: (base.pitch ?? 0) + 18 * Math.sin(Math.PI * t) }),
};

describe('程序化属性 · 默认值与拖拽', () => {
  it('只合并已声明的有限覆盖值，缺失键回落默认值', () => {
    expect(resolvePropertyDefaults(properties, { yaw: 30, bogus: 99 })).toEqual({ yaw: 30, pitch: 26 });
    expect(resolvePropertyDefaults(properties, { yaw: Number.NaN })).toEqual({ yaw: 0, pitch: 26 });
  });

  it('拖拽按 axis 取 dx / dy，乘 scale 并夹到属性范围', () => {
    const binding = {
      event: 'drag' as const,
      target: 'self' as const,
      props: { yaw: { scale: 0.5, axis: 'x' as const }, pitch: { scale: 0.5, axis: 'y' as const } },
    };
    const next = applyDragBinding(binding, { yaw: 0, pitch: 26 }, 100, 200, properties);
    expect(next).toEqual({ yaw: 50, pitch: 70 });
    expect(applyDragBinding(binding, { yaw: 0, pitch: 26 }, -10000, -10000, properties)).toEqual({ yaw: -180, pitch: 0 });
  });
});

describe('动作包装 · 求值、烘焙、重烘与采样', () => {
  it('evalAction 按 writes 校验：缺键、额外键、非有限数都抛', () => {
    expect(evalAction(turn, 0, { yaw: 10, pitch: 20 })).toEqual({ yaw: 10, pitch: 20 });
    const bad = (expr: ActionWrap['expr']): ActionWrap => ({ ...turn, expr });
    expect(() => evalAction(bad(() => ({ yaw: 1 })), 0.5, {})).toThrow(/pitch/);
    expect(() => evalAction(bad(() => ({ yaw: 1, pitch: 2, glow: 3 })), 0.5, {})).toThrow(/glow/);
    expect(() => evalAction(bad(() => ({ yaw: Number.NaN, pitch: 0 })), 0.5, {})).toThrow(/有限数/);
  });

  it('2s @30fps 烘成 61 帧，首尾含端点，时间严格递增，改 dur 重烘只拉伸横轴', () => {
    const bake = bakeAction(turn, { yaw: 0, pitch: 26 }, 30, 2);
    expect(bake.frames).toBe(61);
    expect(bake.tracks.yaw?.[0]).toEqual({ t: 0, v: 0 });
    expect(bake.tracks.yaw?.at(-1)).toEqual({ t: 2, v: 90 });
    expect(bake.tracks.pitch?.[0]).toEqual({ t: 0, v: 26 });
    expect(bake.tracks.pitch?.at(-1)).toEqual({ t: 2, v: 26 });
    const times = bake.tracks.yaw?.map((key) => key.t) ?? [];
    expect(times.every((t, i) => i === 0 || t > (times[i - 1] ?? -1))).toBe(true);

    const stretched = bakeAction(turn, { yaw: 0, pitch: 26 }, 30, 4);
    expect(stretched.frames).toBe(121);
    expect(stretched.tracks.yaw?.at(-1)).toEqual({ t: 4, v: 90 });
  });

  it('预览采样读烘焙后的轨道：中点落在轨道线性插值上，非端点不直接调表达式', () => {
    const bake = bakeAction(turn, { yaw: 0, pitch: 26 }, 30, 2);
    const mid = sampleActionTracks(bake.tracks, { yaw: 0, pitch: 26 }, 1);
    expect(mid.yaw).toBe(45);
    expect(mid.pitch).toBe(44);
    const early = sampleActionTracks(bake.tracks, { yaw: 0, pitch: 26 }, 0.5);
    expect(early.yaw).toBeGreaterThan(0);
    expect(early.yaw).toBeLessThan(20);
  });
});

describe('剪辑区 · 通用属性轨道与求值', () => {
  const inst = {
    id: 'cube',
    proto: 'cube-pilot',
    props: { yaw: 0, pitch: 26 },
    propTracks: {
      yaw: [
        { t: 0, v: 0 },
        { t: 2, v: 120 },
      ],
    },
    existence: { at: 1, dur: 3 },
    placement: { x: 0, y: 0, rot: 0, scale: 1 },
  };

  it('schema 接受 props / propTracks，仍拒超存在时长的属性关键帧', () => {
    const clip = { id: 'intro', duration: 5, exit: { kind: 'cut' }, instances: [inst] };
    expect(ClipCoreSchema.safeParse(clip).success).toBe(true);
    const bad = { ...inst, propTracks: { yaw: [{ t: 4, v: 1 }] } };
    expect(ClipCoreSchema.safeParse({ ...clip, instances: [bad] }).success).toBe(false);
  });

  it('evaluateInstanceProps 按局部秒采样，缺轨属性回落静态值', () => {
    expect(evaluateInstanceProps(inst as never, 0)).toEqual({ yaw: 0, pitch: 26 });
    expect(evaluateInstanceProps(inst as never, 1)).toEqual({ yaw: 60, pitch: 26 });
    expect(evaluateInstanceProps(inst as never, 2)).toEqual({ yaw: 120, pitch: 26 });
  });

  it('evaluateCoreInstance 把属性读数带进状态（供 draw 与面板共用）', () => {
    const state = evaluateCoreInstance(inst as never, 2);
    expect(state?.props).toEqual({ yaw: 60, pitch: 26 });
    expect(state?.localT).toBe(1);
  });
});
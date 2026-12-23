// 自定义动作包装（proto.json 的 customActions）：schema 形状 + 运行时编译成 ActionWrap。
import { describe, expect, it } from 'vitest';
import { PrototypeSchema } from '../../contract/schema/index';
import { validate } from '../../contract/validate';
import { bakeAction, evalAction } from '../../runtime/action-wrap';
import { createCode } from '../../runtime/interpreters/code';

const properties = {
  yaw: { label: '偏航', default: 0, min: -180, max: 180, unit: 'deg' },
  pitch: { label: '俯仰', default: 26, min: 0, max: 70 },
  spin: { label: '离散', default: 0, continuous: false },
};

const moduleWithControls = (extra: Record<string, unknown> = {}) => ({
  draw: () => {},
  properties,
  ...extra,
});

const parseWith = (customActions: unknown) => {
  const raw = {
    kind: 'cube-pilot',
    engine: 'code',
    file: 'prototypes/cube-pilot/code.js',
    spec: {},
    customActions,
  };
  return validate(PrototypeSchema, raw, 'prototypes/cube-pilot/proto.json');
};

const parsedProto = (customActions?: unknown) => {
  const raw: Record<string, unknown> = {
    kind: 'cube-pilot',
    engine: 'code',
    file: 'prototypes/cube-pilot/code.js',
    spec: {},
  };
  if (customActions !== undefined) raw.customActions = customActions;
  const result = validate(PrototypeSchema, raw, 'prototypes/cube-pilot/proto.json');
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  if (result.data.engine !== 'code') throw new Error('夹具不是 code 原型');
  return result.data;
};

const wave = {
  id: 'wave',
  label: '摆头',
  dur: 2,
  lockDur: true,
  easing: 'linear',
  tracks: [{ prop: 'yaw', from: 10, to: 130 }],
};

describe('proto.json · customActions 形状', () => {
  it('缺省保留缺省（不补空表）；合法动作保留字段，lockDur / easing 有默认值', () => {
    const plain = parsedProto();
    expect(plain.customActions).toBeUndefined();

    const result = parseWith([{ id: 'a', label: '转头', dur: 1.5, tracks: [{ prop: 'yaw', from: 0, to: 90 }] }]);
    expect(result.ok, result.ok ? '' : JSON.stringify(result.errors)).toBe(true);
    if (result.ok && result.data.engine === 'code') {
      expect(result.data.customActions?.[0]).toEqual({
        id: 'a',
        label: '转头',
        dur: 1.5,
        lockDur: false,
        easing: 'linear',
        tracks: [{ prop: 'yaw', from: 0, to: 90 }],
      });
    }
  });

  it('空 tracks / 重复属性 / 重复动作 id / 非法 easing / 非正 dur 都拒', () => {
    const bad = (patch: Record<string, unknown>) => {
      const result = parseWith([{ ...wave, ...patch }]);
      expect(result.ok).toBe(false);
      if (!result.ok) return result.errors.map((item) => item.path);
      return [];
    };
    expect(bad({ tracks: [] })[0]).toContain('customActions[0].tracks');
    expect(bad({ tracks: [{ prop: 'yaw', from: 0, to: 1 }, { prop: 'yaw', from: 1, to: 2 }] })[0]).toContain('tracks[1].prop');
    expect(bad({ easing: 'bounce' })[0]).toContain('customActions[0].easing');
    expect(bad({ dur: 0 })[0]).toContain('customActions[0].dur');

    const dup = parseWith([wave, { ...wave, label: '另一个' }]);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.errors[0]?.path).toContain('customActions[1].id');
  });

  it('多余键仍按 strict 拒掉', () => {
    const result = parseWith([{ ...wave, expr: 'x' }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]?.path).toContain('customActions[0].expr');
  });

  it('新式包装轨道用 keys 关键帧；from/to 与 keys 互斥、时间必须递增', () => {
    const keys = [{ t: 0, v: 0 }, { t: 0.5, v: 100 }, { t: 1, v: 40 }];
    const ok = parseWith([{ ...wave, dur: 1, tracks: [{ prop: 'yaw', keys }] }]);
    expect(ok.ok, ok.ok ? '' : JSON.stringify(ok.errors)).toBe(true);
    const both = parseWith([{ ...wave, tracks: [{ prop: 'yaw', keys, from: 0, to: 1 }] }]);
    expect(both.ok).toBe(false);
    const unordered = parseWith([{ ...wave, tracks: [{ prop: 'yaw', keys: [{ t: 0.5, v: 0 }, { t: 0.5, v: 1 }] }] }]);
    expect(unordered.ok).toBe(false);
  });
});

describe('运行时 · customActions 编译成 ActionWrap', () => {
  it('合并进 material.actions，writes 自动派生，固定 from → to（不叠加 base）', () => {
    const proto = parsedProto([wave]);
    const material = createCode(proto, moduleWithControls());
    expect(material.actions.map((action) => action.id)).toEqual(['wave']);
    const action = material.actions[0];
    expect(action).toMatchObject({ id: 'wave', label: '摆头', dur: 2, lockDur: true, writes: ['yaw'] });
    // base 很大也不影响：自定义包装的起点就是写在轨道里的 from。
    expect(evalAction(action!, 0, { yaw: 999, pitch: 26 })).toEqual({ yaw: 10 });
    expect(evalAction(action!, 0.5, { yaw: 999, pitch: 26 })).toEqual({ yaw: 70 });
    expect(evalAction(action!, 1, { yaw: 999, pitch: 26 })).toEqual({ yaw: 130 });
  });

  it('inOut 走缓入缓出曲线，烘焙按 fps 采样并保留首尾', () => {
    const proto = parsedProto([{ ...wave, easing: 'inOut', dur: 1, tracks: [{ prop: 'yaw', from: 0, to: 100 }, { prop: 'pitch', from: 10, to: 50 }] }]);
    const material = createCode(proto, moduleWithControls());
    const action = material.actions[0]!;
    const early = evalAction(action, 0.25, {}).yaw ?? 0;
    expect(early).toBeCloseTo(14.6447, 3);
    expect(evalAction(action, 0.25, {}).pitch ?? 0).toBeCloseTo(10 + 40 * 0.146447, 3);
    expect(action.writes).toEqual(['yaw', 'pitch']);

    const bake = bakeAction(action, { yaw: 0, pitch: 26 }, 30);
    expect(bake.frames).toBe(31);
    expect(bake.tracks.yaw?.[0]).toEqual({ t: 0, v: 0 });
    expect(bake.tracks.yaw?.at(-1)).toEqual({ t: 1, v: 100 });
    expect(bake.tracks.pitch?.[0]).toEqual({ t: 0, v: 10 });
    expect(bake.tracks.pitch?.at(-1)).toEqual({ t: 1, v: 50 });
  });

  it('关键帧包装按段插值，烘焙与 clip 使用同一套采样', () => {
    const proto = parsedProto([{
      ...wave, dur: 1, easing: 'linear',
      tracks: [{ prop: 'yaw', keys: [{ t: 0, v: 0 }, { t: 0.5, v: 100 }, { t: 1, v: 40 }] }],
    }]);
    const action = createCode(proto, moduleWithControls()).actions[0]!;
    expect(evalAction(action, 0, {}).yaw).toBe(0);
    expect(evalAction(action, 0.25, {}).yaw).toBe(50);
    expect(evalAction(action, 0.5, {}).yaw).toBe(100);
    expect(evalAction(action, 0.75, {}).yaw).toBe(70);
    expect(evalAction(action, 1, {}).yaw).toBe(40);
    const bake = bakeAction(action, { yaw: 0 }, 4);
    expect(bake.tracks.yaw?.map((key) => key.v)).toEqual([0, 50, 100, 70, 40]);
  });

  it('关键帧超出 dur 在加载期拒绝', () => {
    const bad = parsedProto([{ ...wave, dur: 1, tracks: [{ prop: 'yaw', keys: [{ t: 0, v: 0 }, { t: 1.2, v: 1 }] }] }]);
    expect(() => createCode(bad, moduleWithControls())).toThrow(/超出动作时长/);
  });

  it('与固有动作共存；引用未声明 / 离散属性或与固有动作重名都在加载期拒', () => {
    const turn = { id: 'turn', label: '转', dur: 2, writes: ['yaw'], expr: () => ({ yaw: 90 }) };
    const mixed = createCode(
      parsedProto([wave]),
      moduleWithControls({ actions: [turn] }),
    );
    expect(mixed.actions.map((action) => action.id)).toEqual(['turn', 'wave']);
  });

  it('非法属性引用 / 重名在 createCode 抛错', () => {
    const badProp = parsedProto([{ ...wave, tracks: [{ prop: 'nope', from: 0, to: 1 }] }]);
    expect(() => createCode(badProp, moduleWithControls())).toThrow(/未声明/);

    const badDiscrete = parsedProto([{ ...wave, tracks: [{ prop: 'spin', from: 0, to: 1 }] }]);
    expect(() => createCode(badDiscrete, moduleWithControls())).toThrow(/离散/);

    const turn = { id: 'turn', label: '转', dur: 2, writes: ['yaw'], expr: () => ({ yaw: 90 }) };
    const collision = parsedProto([{ ...wave, id: 'turn' }]);
    expect(() => createCode(collision, moduleWithControls({ actions: [turn] }))).toThrow(/重名/);
  });
});
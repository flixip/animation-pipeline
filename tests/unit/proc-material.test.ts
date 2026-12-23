// 程序化素材 MVP 纯逻辑：
//   - code.js 的 inspect 字段校验 + 默认值自动从 spec 取；
//   - draw 收到实例局部秒 ctx.time、视图 scale/alpha 该应用的变换；
//   - ClipInstance.spec 进 schema；patchCoreSpec 浅合并 / 删键 / 拒绝非纯数据。
import { describe, expect, it } from 'vitest';
import type { Raster } from '../../contract/types';
import { world } from '../../contract/types';
import type { Prototype } from '../../contract/schema/prototype';
import { ClipCoreSchema } from '../../contract/schema/clip-core';
import { PrototypeSchema } from '../../contract/schema/index';
import { validate } from '../../contract/validate';
import { assertCodeSource } from '../../contract/code-source.ts';
import { assertCodeExport, createCode } from '../../runtime/interpreters/code';
import { CoreEditError, patchCoreSpec } from '../../host/app/core-edit';

const codeProto = (kind = 'cube3d'): Extract<Prototype, { engine: 'code' }> => {
  const result = validate(
    PrototypeSchema,
    { kind, engine: 'code', file: `prototypes/${kind}/code.js`, spec: {} },
    `${kind}/proto.json`,
  );
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  if (result.data.engine !== 'code') throw new Error('夹具不是 code');
  return result.data;
};

function recorder(): { raster: Raster; ops: string[] } {
  const ops: string[] = [];
  const raster: Raster = {
    save: () => ops.push('save'),
    restore: () => ops.push('restore'),
    translate: (dx, dy) => ops.push(`translate ${dx},${dy}`),
    rotate: (radians) => ops.push(`rotate ${radians.toFixed(4)}`),
    scale: (factor) => ops.push(`scale ${factor}`),
    alpha: (value) => ops.push(`alpha ${value}`),
    rect: (x, y, w, h, color) => ops.push(`rect ${x},${y},${w},${h} ${color}`),
    path: (d) => ops.push(`path ${d}`),
    text: (t, x, y) => ops.push(`text ${t} ${x},${y}`),
    mesh: () => {},
  };
  return { raster, ops };
}

const moduleBase = {
  spec: { speed: 90, label: '顺', color: '#4da3ff' },
  inspect: [
    {
      id: 'cube',
      label: '3D 方块',
      fields: [
        { key: 'speed', label: '速度', control: 'number', valuePath: 'spec', min: 0, max: 720 },
        { key: 'label', label: '方向', control: 'select', valuePath: 'spec', options: ['顺', '逆'] },
        { key: 'color', label: '颜色', control: 'color', valuePath: 'spec' },
      ],
    },
  ],
  draw: () => {},
};

describe('程序化素材 · inspect 字段契约', () => {
  it('静态 inspect 通过校验，并自动从 spec 补上每个字段的 default', () => {
    const material = createCode(codeProto(), moduleBase);
    const groups = material.inspect?.({
      id: 'a',
      proto: 'cube3d',
      at: world(0, 0),
      structure: {},
      content: {},
      box: { x: 0, y: 0, w: 100, h: 100 },
      alpha: 1,
      focus: 0,
      depth: 1,
      z: 0,
      spec: {},
    });
    expect(groups).toEqual([
      {
        id: 'cube',
        label: '3D 方块',
        fields: [
          expect.objectContaining({ key: 'speed', default: 90, control: 'number' }),
          expect.objectContaining({ key: 'label', default: '顺', control: 'select' }),
          expect.objectContaining({ key: 'color', default: '#4da3ff', control: 'color' }),
        ],
      },
    ]);
  });

  it('字段 control 不认识 / 不在 spec 默认值里 / 多出键都拒', () => {
    const withInspect = (inspect: unknown) => ({ ...moduleBase, inspect });
    expect(() =>
      assertCodeExport(withInspect([{ id: 'g', label: 'G', fields: [{ key: 'speed', label: 'S', control: 'slider', valuePath: 'spec' }] }]), 'x'),
    ).toThrow(/control/);
    expect(() =>
      assertCodeExport(withInspect([{ id: 'g', label: 'G', fields: [{ key: 'nope', label: 'S', control: 'number', valuePath: 'spec' }] }]), 'x'),
    ).toThrow(/spec 默认值/);
    expect(() =>
      assertCodeExport(
        withInspect([{ id: 'g', label: 'G', fields: [{ key: 'speed', label: 'S', control: 'number', valuePath: 'spec', extra: 1 }], }]),
        'x',
      ),
    ).toThrow(/extra/);
    expect(() =>
      assertCodeExport(withInspect([{ id: 'g', label: 'G', fields: [{ key: 'speed', label: 'S', control: 'number', valuePath: 'spec', default: { bad: () => 1 } }] }]), 'x'),
    ).toThrow(/纯数据/);
  });
});

describe('程序化素材 · draw 收局部秒 + 视图变换', () => {
  const view = (over: Partial<Parameters<NonNullable<ReturnType<typeof createCode>['draw']>>[1]> = {}) => ({
    id: 'a',
    proto: 'cube3d',
    at: world(30, 40),
    structure: {},
    content: {},
    box: { x: 0, y: 0, w: 100, h: 60 },
    alpha: 1,
    focus: 0,
    depth: 1,
    z: 0,
    spec: {},
    ...over,
  });

  it('ctx.time 等于 view.time（缺省 0），并应用 scale / alpha', () => {
    const seen: unknown[] = [];
    const material = createCode(codeProto(), {
      spec: { speed: 90 },
      draw: (_raster: Raster, _box: unknown, spec: unknown, ctx: unknown) => {
        seen.push({ spec, ctx });
      },
    });
    const { raster, ops } = recorder();
    material.draw(raster, view({ time: 1.25, scale: 0.5, rot: 90, alpha: 0.4 }));
    expect(seen).toEqual([{ spec: { speed: 90 }, ctx: { time: 1.25, props: {}, state: {} } }]);
    expect(ops.slice(0, 2)).toEqual(['save', 'translate 30,40']);
    expect(ops).toContain('rotate 1.5708');
    expect(ops).toContain('scale 0.5');
    expect(ops).toContain('alpha 0.4');

    ops.length = 0;
    material.draw(raster, view());
    expect(seen[1]).toEqual({ spec: { speed: 90 }, ctx: { time: 0, props: {}, state: {} } });
    expect(ops.slice(0, 2)).toEqual(['save', 'translate 30,40']);
    expect(ops.some((op) => op.startsWith('rotate'))).toBe(false);
  });

  it('源码门禁仍生效（draw 能读 time 也不许读 Math.random/Date.now）', () => {
    expect(() => assertCodeSource('export default { draw(r, b, s, c) { const t = Date.now(); } };', 'x')).toThrow(/Date.now/);
  });
});

describe('程序化素材 · ClipInstance.spec 与 patchCoreSpec', () => {
  const clip = {
    id: 'intro',
    duration: 5,
    exit: { kind: 'cut' },
    instances: [
      {
        id: 'cube3d',
        proto: 'cube3d',
        spec: { speed: 90, direction: '顺时针' },
        existence: { at: 0, dur: 2 },
        placement: { x: 960, y: 540, rot: 0, scale: 1 },
      },
    ],
  } as const;

  it('schema 接受实例 spec（strict 仍拒绝未知实例字段）', () => {
    expect(ClipCoreSchema.safeParse(clip).success).toBe(true);
    expect(ClipCoreSchema.safeParse({ ...clip, instances: [{ ...clip.instances[0], bogus: 1 }] }).success).toBe(false);
  });

  it('浅合并；undefined 删键；值必须是有限数 / 纯数据', () => {
    const next = patchCoreSpec(clip as never, 'cube3d', { speed: 180, color: '#fff', nested: { a: [1, 2] } });
    expect(next.instances[0]?.spec).toEqual({ speed: 180, direction: '顺时针', color: '#fff', nested: { a: [1, 2] } });
    const removed = patchCoreSpec(next, 'cube3d', { color: undefined, nested: undefined });
    expect(removed.instances[0]?.spec).toEqual({ speed: 180, direction: '顺时针' });
    const empty = patchCoreSpec(
      { ...clip, instances: [{ ...clip.instances[0], spec: { speed: 1 } }] } as never,
      'cube3d',
      { speed: undefined },
    );
    expect(empty.instances[0]).not.toHaveProperty('spec');
    expect(() => patchCoreSpec(clip as never, 'cube3d', { speed: Number.NaN })).toThrow(CoreEditError);
    expect(() => patchCoreSpec(clip as never, 'cube3d', { fn: () => 1 })).toThrow(/纯数据/);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => patchCoreSpec(clip as never, 'cube3d', { weird: cyclic })).toThrow(/循环引用/);
  });
});
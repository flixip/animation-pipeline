// B1a2 · 程序化引擎：导出形状、控制面校验、源码门禁、draw/measure 接线
//
// 这一批只测"能不能被安全地装进片子"，不测"画得好不好看"：
//   · 坏 properties / bindings / actions 必须在加载期被拒；
//   · `measure` 缺省就等于给定的盒子，给了就必须是有限、非负；
//   · `draw` 只收 (raster, box, spec)，不收 `t`——给了 t 就多一条属性组覆盖不到的通道。
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Raster } from '../../contract/types';
import { world } from '../../contract/types';
import type { Prototype } from '../../contract/schema/prototype';
import { PrototypeSchema } from '../../contract/schema/index';
import { validate } from '../../contract/validate';
import { assertCodeSource } from '../../contract/code-source.ts';
import { assertCodeExport, createCode, loadCode } from '../../runtime/interpreters/code';
import { createMaterial } from '../../runtime/interpreters/registry';

const codeProto = (kind = 'spark'): Extract<Prototype, { engine: 'code' }> => {
  const raw = { kind, engine: 'code', file: 'prototypes/spark/code.js', spec: {} };
  const result = validate(PrototypeSchema, raw, 'spark/proto.json');
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  if (result.data.engine !== 'code') throw new Error('夹具不是 code');
  return result.data;
};

/** 只记调用序列：这套东西的全部可观测输出就是"画到哪、多大"。 */
function recorder(): { raster: Raster; ops: string[] } {
  const ops: string[] = [];
  const raster: Raster = {
    save: () => ops.push('save'),
    restore: () => ops.push('restore'),
    translate: (dx, dy) => ops.push(`translate ${dx},${dy}`),
    rotate: (radians) => ops.push(`rotate ${radians.toFixed(4)}`),
    scale: (factor) => ops.push(`scale ${factor}`),
    alpha: (value) => ops.push(`alpha ${value}`),
    rect: (x, y, w, h, color, radius) =>
      ops.push(`rect ${x},${y},${w},${h} ${color}${radius === undefined ? '' : ` r${radius}`}`),
    path: (d) => ops.push(`path ${d}`),
    text: (t, x, y, o) => ops.push(`text ${t} ${x},${y} ${o.align} ${o.font} ${o.color}`),
    mesh: (points, faces, wires) => ops.push(`mesh ${points.length}/${faces.length}/${wires.length}`),
  };
  return { raster, ops };
}

/** 记录 draw 收到了什么：这条用例的全部价值在于"入参对不对"。 */
function spyModule() {
  const seen: { box: unknown; spec: unknown; at: string }[] = [];
  const module = {
    spec: { arms: 5, len: 40 },
    draw: (raster: Raster, box: unknown, spec: unknown) => {
      seen.push({ box, spec, at: 'called' });
      raster.rect(0, 0, 10, 10, '#000');
    },
  };
  return { module, seen };
}

const instantiated = (id: string, spec: Record<string, unknown>, box = { x: 0, y: 0, w: 100, h: 60 }) => ({
  id,
  proto: 'spark',
  at: world(30, 40),
  structure: {},
  box,
  alpha: 1,
  focus: 1,
  depth: 1,
  content: {},
  z: 0,
  spec,
});

const loaderOf = (source: string, module: unknown) => async () => ({ source, module });

describe('导出形状 · 只认 spec / draw / measure / properties / bindings / actions / inspect', () => {
  it('正常模块能过，draw 拿到的 box 是局部的、spec 是默认值', () => {
    const { module, seen } = spyModule();
    const material = createCode(codeProto(), module);
    const { raster, ops } = recorder();

    material.draw(raster, instantiated('A', {}));

    expect(ops.slice(0, 2)).toEqual(['save', 'translate 30,40']);
    expect(seen[0]?.box).toEqual({ x: 0, y: 0, w: 100, h: 60 });
    expect(seen[0]?.spec).toEqual({ arms: 5, len: 40 });
  });

  it('实例 spec 是浅合并覆盖，不深合并', () => {
    const { module, seen } = spyModule();
    const { raster } = recorder();
    createCode(codeProto(), module).draw(raster, instantiated('A', { len: 80 }));
    expect(seen[0]?.spec).toEqual({ arms: 5, len: 80 });
  });

  it('同一份实例连画两次，调用序列完全相同', () => {
    const { module } = spyModule();
    const material = createCode(codeProto(), module);
    const first = recorder();
    const second = recorder();
    material.draw(first.raster, instantiated('A', {}));
    material.draw(second.raster, instantiated('A', {}));
    expect(first.ops).toEqual(second.ops);
  });

  it('没有 draw 直接拒', () => {
    expect(() => assertCodeExport({ spec: {} }, 'spark')).toThrow(/没有 draw/);
  });

  it('多出一个键就拒（不许有"我们不知道的契约"）', () => {
    expect(() => assertCodeExport({ draw: () => {}, tick: () => {} }, 'spark')).toThrow(/tick/);
  });

  it('默认导出是函数也拒', () => {
    expect(() => assertCodeExport(() => {}, 'spark')).toThrow(/必须是对象/);
  });
});

describe('measure · 缺省就是给定盒子，给了就必须是合法盒子', () => {
  it('没写 measure 时返回给定的（局部）盒子', () => {
    const material = createCode(codeProto(), { draw: () => {} });
    expect(material.measure?.(instantiated('A', {}, { x: 5, y: 6, w: 100, h: 60 }))).toEqual({
      x: 0,
      y: 0,
      w: 100,
      h: 60,
    });
  });

  it('自定义 measure 生效，且过了 round4', () => {
    const material = createCode(codeProto(), {
      draw: () => {},
      // 1e-9 的偏差不该进 callHash（D10），和 fig 的 cos(90°) 是同一类尾巴。
      measure: (box: { w: number; h: number; x: number; y: number }) => ({
        x: 0,
        y: 0,
        w: box.w * 1.000000001,
        h: box.h,
      }),
    });
    expect(material.measure?.(instantiated('A', {}))).toEqual({ x: 0, y: 0, w: 100, h: 60 });
  });

  it('measure 返回 NaN 时抛，点名原型', () => {
    const material = createCode(codeProto(), {
      draw: () => {},
      measure: () => ({ x: 0, y: 0, w: Number.NaN, h: 10 }),
    });
    expect(() => material.measure?.(instantiated('A', {}))).toThrow(/spark/);
  });

  it('measure 返回负宽高时抛', () => {
    const material = createCode(codeProto(), {
      draw: () => {},
      measure: () => ({ x: 0, y: 0, w: -1, h: 10 }),
    });
    expect(() => material.measure?.(instantiated('A', {}))).toThrow(/负宽高/);
  });
});

describe('控制面 · 坏 properties / bindings / actions 停在加载期', () => {
  const props = {
    yaw: { label: '偏航', default: 0, min: -180, max: 180, unit: 'deg' },
    pitch: { label: '俯仰', default: 26, min: 0, max: 70 },
    static: { label: '不可写', default: 1, writable: false },
  };
  const withControls = (patch: Record<string, unknown>) => ({ draw: () => {}, ...patch });
  const turn = { id: 'turn', label: '转', dur: 2, writes: ['yaw'], expr: (_t: number, base: Record<string, number>) => ({ yaw: (base.yaw ?? 0) + 90 }) };

  it('合法声明被保留并补默认值', () => {
    const material = createCode(
      codeProto(),
      withControls({
        properties: props,
        bindings: [{ event: 'drag', props: { yaw: { scale: 0.5 }, pitch: { scale: 0.5, axis: 'y' } } }],
        actions: [turn],
      }),
    );
    expect(Object.keys(material.properties)).toEqual(['yaw', 'pitch', 'static']);
    expect(material.properties.yaw).toMatchObject({ label: '偏航', type: 'number', continuous: true, default: 0 });
    expect(material.bindings[0]).toEqual({
      event: 'drag',
      target: 'self',
      props: { yaw: { scale: 0.5, axis: 'x' }, pitch: { scale: 0.5, axis: 'y' } },
    });
    expect(material.actions[0]).toMatchObject({ id: 'turn', label: '转', dur: 2, lockDur: false, writes: ['yaw'] });
  });

  it('属性缺 default / 范围反了 / 类型未知都拒', () => {
    expect(() => createCode(codeProto(), withControls({ properties: { a: { label: 'A' } } }))).toThrow(/缺 default/);
    expect(() => createCode(codeProto(), withControls({ properties: { a: { default: 1, min: 2, max: 1 } } }))).toThrow(/min 不能大于 max/);
    expect(() => createCode(codeProto(), withControls({ properties: { a: { default: 1, type: 'string' } } }))).toThrow(/number/);
  });

  it('绑定只许引用已声明、可写、连续的属性；事件形状错误拒', () => {
    expect(() => createCode(codeProto(), withControls({ bindings: [{ event: 'drag', props: { nope: { scale: 1 } } }] }))).toThrow(/未声明/);
    expect(() => createCode(codeProto(), withControls({ properties: props, bindings: [{ event: 'drag', props: { static: { scale: 1 } } }] }))).toThrow(/只读/);
    expect(() => createCode(codeProto(), withControls({ properties: props, bindings: [{ event: 'wheel', props: { yaw: { scale: 1 } } }] }))).toThrow(/不能写 props/);
    expect(() => createCode(codeProto(), withControls({ properties: props, bindings: [{ event: 'wheel', apply: () => ({ yaw: 1 }) }] }))).not.toThrow();
    expect(() => createCode(codeProto(), withControls({ properties: props, bindings: [{ event: 'click', resolve: () => ({ action: 'turn' }) }], actions: [turn] }))).not.toThrow();
    expect(() => createCode(codeProto(), withControls({ properties: props, bindings: [{ event: 'click', action: 'turn' }], actions: [turn] }))).not.toThrow();
    expect(() => createCode(codeProto(), withControls({ properties: props, bindings: [{ event: 'click' }] }))).toThrow(/action id/);
  });

  it('动作：重名 / writes 未声明 / 非连续 / 缺 expr / 缺 dur 都拒', () => {
    expect(() => createCode(codeProto(), withControls({ properties: props, actions: [turn, turn] }))).toThrow(/重名/);
    expect(() => createCode(codeProto(), withControls({ actions: [{ ...turn, writes: ['nope'] }] }))).toThrow(/未声明/);
    expect(() => createCode(codeProto(), withControls({ properties: { z: { default: 0, continuous: false } }, actions: [{ ...turn, writes: ['z'] }] }))).toThrow(/离散/);
    expect(() => createCode(codeProto(), withControls({ properties: props, actions: [{ ...turn, expr: 1 }] }))).toThrow(/expr/);
    expect(() => createCode(codeProto(), withControls({ properties: props, actions: [{ ...turn, dur: 0 }] }))).toThrow(/dur/);
    expect(() => createCode(codeProto(), withControls({ properties: props, actions: [{ ...turn, extra: 1 }] }))).toThrow(/extra/);
  });
});

describe('源码门禁 · 读时钟、读随机、碰 DOM、import 都不许', () => {
  const ok = 'export default { draw(ctx, box) { ctx.rect(0, 0, box.w, box.h, "#000"); } };';

  it('干净源码通过', () => {
    expect(() => assertCodeSource(ok, 'spark')).not.toThrow();
  });

  it('Math.random / Date.now / new Date / document 各一条都拒', () => {
    for (const [snippet, name] of [
      ['const r = Math.random();', 'Math.random'],
      ['const t = Date.now();', 'Date.now'],
      ['const d = new Date();', 'new Date'],
      ['document.body.appendChild(x);', 'document'],
    ] as const) {
      expect(() => expect(assertCodeSource(snippet, 'spark')).not.toThrow()).toThrow(name);
    }
  });

  it('import 与 require 都拒（code.js 是纯 ESM，不引任何东西）', () => {
    expect(() => assertCodeSource("import { z } from 'zod';", 'spark')).toThrow(/import/);
    expect(() => assertCodeSource("const z = require('zod');", 'spark')).toThrow(/require/);
  });

  it('注释里提到不算违规（解释不是违规）', () => {
    const annotated = '// 这里不许 Math.random，也别用 Date.now\n' + ok;
    expect(() => assertCodeSource(annotated, 'spark')).not.toThrow();
  });
});

describe('加载期 · loader 是外部给的，文件系统不归 runtime', () => {
  it('loadCode 先扫源码再校验导出：坏源码先报', async () => {
    const bad = 'export default { draw() { Math.random(); } };';
    await expect(
      loadCode(codeProto(), loaderOf(bad, { draw: () => {} })),
    ).rejects.toThrow(/Math.random/);
  });

  it('loader 抛错时带上文件路径与原型名', async () => {
    const failing = async () => {
      throw new Error('ENOENT');
    };
    await expect(loadCode(codeProto(), failing)).rejects.toThrow(/spark.*code\.js.*ENOENT/);
  });

  it('registry：code 有加载器就能装，没加载器就点名说清楚', async () => {
    const proto = codeProto();
    const module = { draw: () => {} };
    await expect(createMaterial(proto, { loadCode: loaderOf('export default {};', module) })).resolves.toMatchObject({
      kind: 'spark',
    });
    await expect(createMaterial(proto)).rejects.toThrow(/没给加载器/);
  });

  it('registry：host 仍然拒，且点名期数', async () => {
    const raw = { kind: 'street', engine: 'host', file: 'x.js', spec: {} };
    const result = validate(PrototypeSchema, raw, 'street/proto.json');
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    await expect(createMaterial(result.data)).rejects.toThrow(/B6/);
  });

  it('真文件：写成 code.js 再用 import() 装，能画（dev 那条路）', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'anim-code-'));
    try {
      const file = path.join(dir, 'code.js');
      const source = [
        'export default {',
        '  spec: { len: 10 },',
        '  properties: { len: { label: "边长", default: 10, min: 1, max: 100 } },',
        '  draw(ctx, box, spec, view) { ctx.rect(0, 0, view.props.len, box.h, "#123456"); },',
        '  actions: [{ id: "grow", label: "长", dur: 1, writes: ["len"], expr: (t, base) => ({ len: base.len + 10 * t }) }],',
        '};',
      ].join('\n');
      writeFileSync(file, source, 'utf8');

      const loadedFromDisk = async () => ({
        source,
        module: (await import(pathToFileURL(file).href)).default,
      });

      const material = await createMaterial(codeProto(), { loadCode: loadedFromDisk });
      const { raster, ops } = recorder();
      material.draw(raster, instantiated('A', {}));
      expect(ops).toContain('rect 0,0,10,60 #123456');
      expect(material.actions.map((action) => action.id)).toEqual(['grow']);
      expect(material.properties.len).toMatchObject({ default: 10 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});



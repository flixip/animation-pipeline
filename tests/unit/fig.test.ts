// B1a · fig 解释器：盒子、绘制指令、派生能力、加载期拒绝
//
// 用例分两类，别混：
//   1. 几何：盒子在多少像素上——手算过一遍才写进来，断言的是数；
//   2. 指令：画到哪、画多大——用一个记录器收 `Raster` 调用，不启 canvas。
// "同 t 同 hash" 属于 c 段的整帧验收，这里只保证单帧可复现。
import { describe, expect, it } from 'vitest';
import type { Box, Raster } from '../../contract/types';
import { world } from '../../contract/types';
import type { FigProto } from '../../contract/schema/fig';
import { PrototypeSchema } from '../../contract/schema/index';
import { validate } from '../../contract/validate';
import { createFig, drawFig, figPartBoxes, measureFig } from '../../runtime/interpreters/fig';
import { cardProto, textProto } from '../support/fixtures.ts';

const card = (): FigProto => cardProto('card');
const text = (): FigProto => textProto('text');

/**
 * 两骨样例：child 在 root 的 (100,0)，部件挂在 child 上。
 * 几何存静息原型空间，因此挂骨部件的 box 直接写在它静息时所在的世界位置（x=100）。
 */
const armProto = (): FigProto => ({
  kind: 'arm',
  engine: 'fig',
  layers: [{ id: 'layer1', name: '图层 1' }],
  bones: [
    { id: 'root', parent: null, x: 0, y: 0, ang: 0, len: 0 },
    { id: 'arm', parent: 'root', x: 100, y: 0, ang: 0, len: 50 },
  ],
  parts: [{ id: 'hand', bone: 'arm', box: { x: 100, y: -10, w: 20, h: 20 }, paint: { type: 'shape' } }],
});

/**
 * 带仿射栈的记录器：`rect` 时把四角过当前矩阵，算出"实际画到哪"。
 *
 * 为什么要单独一个：`InstanceView.box` 本来就是 measure 算出来的，拿它去和 measure 比
 * 是自证（两边同一个输入、同一段数学）。这条记录器算的是 draw **真发出去**的那几个像素，
 * measure 与 draw 只要各写一套几何，这里就会红。
 */
function extentRecorder(): { raster: Raster; extent: () => Box | null } {
  type M = [number, number, number, number, number, number];
  const IDENTITY: M = [1, 0, 0, 1, 0, 0];
  const mul = (m: M, n: M): M => [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];

  let m: M = IDENTITY;
  const stack: M[] = [];
  let box: Box | null = null;
  const at = (x: number, y: number): [number, number] => [
    m[0] * x + m[2] * y + m[4],
    m[1] * x + m[3] * y + m[5],
  ];
  const grow = (pts: readonly [number, number][]): void => {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const next = {
      x: Math.min(...xs),
      y: Math.min(...ys),
      w: Math.max(...xs) - Math.min(...xs),
      h: Math.max(...ys) - Math.min(...ys),
    };
    box =
      box === null
        ? next
        : {
            x: Math.min(box.x, next.x),
            y: Math.min(box.y, next.y),
            w: Math.max(box.x + box.w, next.x + next.w) - Math.min(box.x, next.x),
            h: Math.max(box.y + box.h, next.y + next.h) - Math.min(box.y, next.y),
          };
  };

  const raster: Raster = {
    save: () => void stack.push(m),
    restore: () => void (m = stack.pop() ?? IDENTITY),
    translate: (dx, dy) => void (m = mul(m, [1, 0, 0, 1, dx, dy])),
    rotate: (r) => {
      const c = Math.cos(r);
      const s = Math.sin(r);
      m = mul(m, [c, s, -s, c, 0, 0]);
    },
    scale: (k) => void (m = mul(m, [k, 0, 0, k, 0, 0])),
    alpha: () => {},
    rect: (x, y, w, h) => grow([at(x, y), at(x + w, y), at(x, y + h), at(x + w, y + h)]),
    mesh: (points) => grow(points.map(([x, y]) => at(x, y))),
    path: () => {},
    text: () => {},
  };
  return { raster, extent: () => box };
}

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

describe('几何 ↔ 绘制 · 画出去的范围必须等于 measure 的盒子', () => {
  const viewOf = (
    proto: string,
    at: { x: number; y: number },
    structure: Record<string, number> = {},
  ) => ({
    id: 'x',
    proto,
    at: world(at.x, at.y),
    structure,
    box: { x: at.x, y: at.y, w: 0, h: 0 },
    alpha: 1,
    focus: 1,
    depth: 1,
    content: {},
    z: 0,
    spec: {},
  });

  const closeTo = (actual: Box | null, expected: Box) => {
    expect(actual).not.toBeNull();
    expect(actual?.x ?? NaN).toBeCloseTo(expected.x, 4);
    expect(actual?.y ?? NaN).toBeCloseTo(expected.y, 4);
    expect(actual?.w ?? NaN).toBeCloseTo(expected.w, 4);
    expect(actual?.h ?? NaN).toBeCloseTo(expected.h, 4);
  };

  it('静止：draw 画的矩形范围 = measure', () => {
    const { raster, extent } = extentRecorder();
    createFig(card()).draw(raster, viewOf('card', { x: 0, y: 0 }));
    closeTo(extent(), measureFig(card(), undefined));
  });

  it('根骨转 90°：旋转后的矩形范围 = measure（两套几何若各写一份，这里就红）', () => {
    const { raster, extent } = extentRecorder();
    createFig(card()).draw(raster, viewOf('card', { x: 0, y: 0 }, { root: 90 }));
    closeTo(extent(), measureFig(card(), { root: 90 }));
  });

  it('子骨转 90°：绕父骨末端的偏移也一致', () => {
    const { raster, extent } = extentRecorder();
    createFig(armProto()).draw(raster, viewOf('arm', { x: 0, y: 0 }, { arm: 90 }));
    closeTo(extent(), measureFig(armProto(), { arm: 90 }));
  });

  it('部件带 rot（删骨解绑写下的朝向）：measure 与画面一致，长边立起来', () => {
    // `deleteBoneOf` 把骨局部盒子搬到实例局部时会留下 `rot`（= 骨静息帧的世界角）。
    // measure 若只按原宽高算，盒子与画出来的矩形就错开——2026-12-12 修：四角先绕中心转再量。
    const proto: FigProto = {
      kind: 'plate',
      engine: 'fig',
      layers: [{ id: 'layer1', name: '图层 1' }],
      unit: 1,
      bones: [],
      parts: [{ id: 'p', box: { x: 0, y: -10, w: 100, h: 20 }, rot: 90, paint: { type: 'shape', fill: '#fff' } }],
    };
    const { raster, extent } = extentRecorder();
    createFig(proto).draw(raster, viewOf('plate', { x: 0, y: 0 }));
    closeTo(extent(), measureFig(proto, undefined));
    closeTo(measureFig(proto, undefined), { x: 40, y: -50, w: 20, h: 100 });
  });
});

describe('几何 · measure 是骨链变换后的包围盒', () => {
  it('静止：card 就是它自己的盒子', () => {
    expect(measureFig(card(), undefined)).toEqual({ x: 0, y: 0, w: 320, h: 200 });
  });

  it('根骨转 90°：宽高互换，且向左长出去', () => {
    // (0,0)(320,0)(320,200)(0,200) 顺时针 90° → (0,0)(0,320)(-200,320)(-200,0)
    expect(measureFig(card(), { root: 90 })).toEqual({ x: -200, y: 0, w: 200, h: 320 });
  });

  it('子骨转 90°：部件绕父骨末端转，不在原点', () => {
    expect(measureFig(armProto(), { arm: 90 })).toEqual({ x: 90, y: 0, w: 20, h: 20 });
  });

  it('一个素材一个盒：隔很远的部件也并进同一个 measure，不按部件拆盒', () => {
    // 剪辑页的可选集是“素材实例”，不是部件：同一份 proto 里两个部件相隔 1000，
    // 量出来仍是一个盒（有骨 / 无骨的部件都算），否则画布会给出多个可选对象。
    const proto: FigProto = {
      ...armProto(),
      parts: [
        ...armProto().parts,
        { id: 'far', box: { x: 2000, y: 0, w: 20, h: 20 }, paint: { type: 'shape' } },
      ],
    };
    const boxes = figPartBoxes(proto, undefined);
    const union = {
      x: Math.min(...boxes.map(({ box }) => box.x)),
      y: Math.min(...boxes.map(({ box }) => box.y)),
      w: Math.max(...boxes.map(({ box }) => box.x + box.w)) - Math.min(...boxes.map(({ box }) => box.x)),
      h: Math.max(...boxes.map(({ box }) => box.y + box.h)) - Math.min(...boxes.map(({ box }) => box.y)),
    };
    expect(measureFig(proto, undefined)).toEqual(union);
    expect(measureFig(proto, undefined).w).toBeGreaterThan(1000);
  });

  it('unit 是骨与部件的公共尺度', () => {
    const proto: FigProto = {
      kind: 'unit',
      engine: 'fig',
      layers: [{ id: 'layer1', name: '图层 1' }],
      unit: 48,
      bones: [{ id: 'root', parent: null, x: 1, y: 0, ang: 0, len: 0 }],
      // 几何在静息原型空间：x=1 乘 unit 后落在 48；骨也按同一 unit 换算。
      parts: [{ id: 'p', bone: 'root', box: { x: 1, y: 0, w: 1, h: 1 }, paint: { type: 'shape' } }],
    };
    expect(measureFig(proto, undefined)).toEqual({ x: 48, y: 0, w: 48, h: 48 });
  });

  it('空白素材（0 骨 0 部件）：schema 收，量出 0×0，不抛', () => {
    // B8j：新建素材的起点就是空白，所以"没有部件"从 schema 的错变成合法的空盒子。
    const blank: FigProto = { kind: 'blank', engine: 'fig', layers: [{ id: 'layer1', name: '图层 1' }], unit: 1, bones: [], parts: [] };
    expect(validate(PrototypeSchema, blank, 'proto.json').ok).toBe(true);
    expect(measureFig(blank, undefined)).toEqual({ x: 0, y: 0, w: 0, h: 0 });
  });

  it('部件别名：name 可带空格（给人看），id 仍是引用键', () => {
    const proto: FigProto = {
      kind: 'alias',
      engine: 'fig',
      layers: [{ id: 'layer1', name: '图层 1' }],
      unit: 1,
      bones: [],
      parts: [{ id: 'p1', name: '矩形 1', box: { x: 0, y: 0, w: 10, h: 10 }, paint: { type: 'shape' } }],
    };
    const checked = validate(PrototypeSchema, proto, 'proto.json');
    expect(checked.ok).toBe(true);
    const bad = { ...proto, parts: [{ ...proto.parts[0], id: '矩形 1' }] };
    expect(validate(PrototypeSchema, bad, 'proto.json').ok).toBe(false);
  });

  it('同一个姿态量两次，结果全等（纯函数）', () => {
    const proto = armProto();
    expect(measureFig(proto, { arm: 37 })).toEqual(measureFig(proto, { arm: 37 }));
  });
});

describe('绘制 · 位置只认 at，盒子是派生快照', () => {
  const view = (
    at: { x: number; y: number },
    structure: Record<string, number> = {},
    box = { x: at.x, y: at.y, w: 0, h: 0 },
    content: { text?: string } = {},
  ) => ({
    id: 'A:body',
    proto: 'card',
    at: world(at.x, at.y),
    structure,
    box,
    alpha: 1,
    focus: 1,
    depth: 1,
    content,
    z: 0,
    spec: {},
  });

  it('card 平移到 at 后画一个 320×200 的圆角 mesh（32 点一面）', () => {
    const { raster, ops } = recorder();
    createFig(card()).draw(raster, view({ x: 10, y: 20 }));
    expect(ops).toEqual([
      'save',
      'translate 10,20',
      'save',
      'translate 0,0',
      'rotate 0.0000',
      'translate 0,0',
      'scale 1',
      'mesh 32/1/0',
      'restore',
      'restore',
    ]);
  });

  it('text 画法：center 对齐时锚点在盒子中线，垂直居中', () => {
    const { raster, ops } = recorder();
    createFig(text()).draw(raster, view({ x: 0, y: 0 }));
    expect(ops.at(-3)).toBe('text 示例文字 240,32 center 48px sans-serif #e8e8ef');
  });

  it('content.text 覆盖原型文案（type 的逐字揭示靠这条通道）', () => {
    const { raster, ops } = recorder();
    const box = { x: 0, y: 0, w: 480, h: 64 };
    createFig(text()).draw(raster, view({ x: 0, y: 0 }, {}, box, { text: '一条' }));
    expect(ops.at(-3)).toBe('text 一条 240,32 center 48px sans-serif #e8e8ef');
  });

  it('content.text 为空串 = 明确画空，不是退回原型文案', () => {
    const { raster, ops } = recorder();
    const box = { x: 0, y: 0, w: 480, h: 64 };
    createFig(text()).draw(raster, view({ x: 0, y: 0 }, {}, box, { text: '' }));
    expect(ops.some((op) => op.startsWith('text '))).toBe(false);
  });

  it('姿态变了，原点不动：只影响旋转，不影响 translate', () => {
    const { raster, ops } = recorder();
    const material = createFig(card());
    material.draw(raster, view({ x: 0, y: 0 }, { root: 90 }));
    expect(ops[1]).toBe('translate 0,0');
    expect(ops).toContain('rotate 1.5708');
  });

  it('box 只是快照：给一个错位的 box，画出来的位置不变', () => {
    const { raster, ops } = recorder();
    createFig(card()).draw(raster, view({ x: 7, y: 9 }, {}, { x: -999, y: -999, w: 1, h: 1 }));
    expect(ops[1]).toBe('translate 7,9');
  });

  it('位置变了，姿态不变：structure 原样，translate 跟走', () => {
    const { raster, ops } = recorder();
    const material = createFig(card());
    material.draw(raster, view({ x: 100, y: 50 }, { root: 30 }));
    material.draw(raster, view({ x: 200, y: 80 }, { root: 30 }));
    expect(ops.filter((op) => op.startsWith('translate ') && !op.includes('0,0'))).toEqual([
      'translate 100,50',
      'translate 200,80',
    ]);
    expect(ops.filter((op) => op.startsWith('rotate '))).toEqual(['rotate 0.5236', 'rotate 0.5236']);
  });

  it('绘制不改原型：两次画完，proto 与初值 deep equal', () => {
    const proto = card();
    const before = structuredClone(proto);
    const { raster } = recorder();
    const material = createFig(proto);
    material.draw(raster, view({ x: 0, y: 0 }));
    material.draw(raster, view({ x: 5, y: 5 }, { root: 12 }));
    expect(proto).toEqual(before);
  });
});

describe('画布拾取 · 按部件给透明度', () => {
  const two = (): FigProto => ({
    kind: 'two',
    engine: 'fig',
    layers: [{ id: 'layer1', name: '图层 1' }],
    unit: 1,
    bones: [],
    parts: [
      { id: 'a', box: { x: 0, y: 0, w: 10, h: 10 }, paint: { type: 'shape', points: [[0, 0], [10, 0], [10, 10], [0, 10]], faces: [{ loop: [0, 1, 2, 3] }] } },
      { id: 'b', box: { x: 5, y: 5, w: 10, h: 10 }, paint: { type: 'shape', points: [[5, 5], [15, 5], [15, 15], [5, 15]], faces: [{ loop: [0, 1, 2, 3] }] } },
    ],
  });

  it('alphaOf 只给需要压暗的件发 alpha，悬停件保持原样', () => {
    const { raster, ops } = recorder();
    drawFig(two(), undefined, raster, world(0, 0), undefined, { alphaOf: (part) => (part.id === 'a' ? 1 : 0.2) });
    expect(ops.filter((op) => op.startsWith('alpha '))).toEqual(['alpha 0.2']);
  });

  it('不传 opts 时不发 alpha：产物不受拾取预览影响', () => {
    const { raster, ops } = recorder();
    drawFig(two(), undefined, raster, world(0, 0));
    expect(ops.filter((op) => op.startsWith('alpha '))).toEqual([]);
  });

  it('M3-03 整层不透明度：整层 0.5 逐件发 alpha 0.5（产物同口径）', () => {
    const { raster, ops } = recorder();
    const proto = two();
    drawFig({ ...proto, layers: [{ id: 'layer1', name: '图层 1', opacity: 0.5 }] }, undefined, raster, world(0, 0));
    expect(ops.filter((op) => op.startsWith('alpha '))).toEqual(['alpha 0.5', 'alpha 0.5']);
  });

  it('M3-03 与拾取压暗相乘，不是互相覆盖', () => {
    const { raster, ops } = recorder();
    const proto = two();
    drawFig({ ...proto, layers: [{ id: 'layer1', name: '图层 1', opacity: 0.5 }] }, undefined, raster, world(0, 0), undefined,
      { alphaOf: (part) => (part.id === 'a' ? 1 : 0.2) });
    expect(ops.filter((op) => op.startsWith('alpha '))).toEqual(['alpha 0.5', 'alpha 0.1']);
  });

  it('M3-03 整层 0：整层跳过（一件都不画）', () => {
    const { raster, ops } = recorder();
    const proto = two();
    drawFig({ ...proto, layers: [{ id: 'layer1', name: '图层 1', opacity: 0 }] }, undefined, raster, world(0, 0));
    expect(ops.filter((op) => op.startsWith('mesh '))).toEqual([]);
  });
});


describe('加载期 · 画不出来的东西不许进', () => {
  it('media 部件在 createFig 就被拒，并点名 B5', () => {
    const proto: FigProto = {
      kind: 'poster',
      engine: 'fig',
      layers: [{ id: 'layer1', name: '图层 1' }],
      bones: [{ id: 'root', parent: null, x: 0, y: 0, ang: 0, len: 0 }],
      parts: [
        {
          id: 'art',
          bone: 'root',
          box: { x: 0, y: 0, w: 10, h: 10 },
          paint: { type: 'media', src: 'media/art.png' },
        },
      ],
    };
    expect(() => createFig(proto)).toThrow(/B5/);
  });

  it('父骨不在前面时，解释器也不静默当根骨', () => {
    const broken = {
      ...armProto(),
      bones: [armProto().bones[1], armProto().bones[0]],
    } as unknown as FigProto;
    expect(() => measureFig(broken, undefined)).toThrow(/父/);
  });

  it('fig 没有构造参数：spec 只收空对象，写进宽高也拒', () => {    // 宽高归 part.box，构造参数通道为空。这条挡的是"顺手把尺寸塞回 spec"。
    const { spec } = createFig(card());
    expect(spec.safeParse({}).success).toBe(true);
    expect(spec.safeParse({ w: 320 }).success).toBe(false);
  });
});

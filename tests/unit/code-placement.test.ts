// 程序化原型默认 placement：proto.json schema + 剪辑区加入实例时直接沿用（不用再改大小）。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core';
import type { Prototype } from '../../contract/schema/prototype';
import { PrototypeSchema } from '../../contract/schema/prototype';
import { ProjectSchema } from '../../contract/schema/project';
import type { Project } from '../../contract/schema/project';
import { addInstanceOf, emptyClipOf } from '../../host/clip/clip-ops';

const codeProto = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: 'belief-net',
  engine: 'code',
  file: 'prototypes/belief-net/code.js',
  spec: {},
  ...extra,
});

const projectOf = (w = 1920, h = 1080): Project => ProjectSchema.parse({
  version: 1, id: 'demo', title: '演示', clips: [], output: { w, h },
  framing: { aspect: w / h, lock: true }, prototypes: ['prototypes/belief-net/proto.json'],
});

const parse = (raw: unknown) => PrototypeSchema.safeParse(raw);

describe('proto.json · placement', () => {
  it('旧 proto 不写 placement 仍然合法', () => {
    const out = parse(codeProto());
    expect(out.success).toBe(true);
    if (out.success && out.data.engine === 'code') expect(out.data.placement).toBeUndefined();
  });

  it('placement 接受合法四通道（x/y/rot/scale）', () => {
    const out = parse(codeProto({ placement: { x: 1160, y: 500, rot: 12, scale: 0.6 } }));
    expect(out.success).toBe(true);
    if (out.success && out.data.engine === 'code') {
      expect(out.data.placement).toEqual({ x: 1160, y: 500, rot: 12, scale: 0.6 });
    }
  });

  it('placement 拒绝 scale<=0、缺字段与多余键', () => {
    expect(parse(codeProto({ placement: { x: 960, y: 540, rot: 0, scale: 0 } })).success).toBe(false);
    expect(parse(codeProto({ placement: { x: 960, y: 540, rot: 0 } })).success).toBe(false);
    expect(parse(codeProto({ placement: { x: 960, y: 540, rot: 0, scale: 1, z: 1 } })).success).toBe(false);
  });
});

describe('剪辑区加入程序化素材沿用 placement', () => {
  it('1920×1080 直接使用保存的位置 / 旋转 / 缩放', () => {
    const proto = parse(codeProto({ placement: { x: 1160, y: 500, rot: 12, scale: 0.6 } }));
    expect(proto.success).toBe(true);
    if (!proto.success) return;
    const next = addInstanceOf(emptyClipOf('intro', 6), proto.data as Prototype, projectOf(), 0);
    const instance = next.instances[0]!;
    expect(instance.placement).toEqual({ x: 1160, y: 500, rot: 12, scale: 0.6 });
    expect(ClipCoreSchema.safeParse(next).success).toBe(true);
  });

  it('换输出画幅只按比例换算 x/y 像素，scale/rot 原样沿用', () => {
    const proto = parse(codeProto({ placement: { x: 1160, y: 500, rot: 12, scale: 0.6 } }));
    if (!proto.success) throw new Error('proto 解析失败');
    const next = addInstanceOf(emptyClipOf('intro', 6), proto.data as Prototype, projectOf(3840, 2160), 0);
    expect(next.instances[0]?.placement).toEqual({ x: 2320, y: 1000, rot: 12, scale: 0.6 });
  });

  it('没有 placement 的程序化素材仍默认居中、scale=1', () => {
    const proto = parse(codeProto());
    if (!proto.success) throw new Error('proto 解析失败');
    const next = addInstanceOf(emptyClipOf('intro', 6), proto.data as Prototype, projectOf(), 0);
    expect(next.instances[0]?.placement).toEqual({ x: 960, y: 540, rot: 0, scale: 1 });
  });
});
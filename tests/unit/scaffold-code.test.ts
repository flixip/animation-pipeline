// 外部脚手架生成 code.js：默认 brief、自定义 brief、非法 brief 拒绝，以及生成源码通过平台门禁与动作冒烟。
import { describe, expect, it } from 'vitest';
import { generateCodeSource } from '../../tools/scaffold/code-template.mjs';
import { validateGeneratedSource } from '../../tools/scaffold-code.mjs';

describe('scaffold-code 生成与校验', () => {
  it('默认 orbital brief 生成合法单文件 ESM，并带默认属性/动作/绑定', async () => {
    const source = generateCodeSource({ kind: 'test-orbital', title: '测试轨道' });
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).toContain('export default');
    expect(source).toContain('spinPulse');
    const exported = await validateGeneratedSource(source, 'test-orbital');
    expect(Object.keys(exported.properties ?? {})).toEqual(['yaw', 'pitch', 'zoom', 'spin', 'glow']);
    expect((exported.actions ?? []).map((item) => item.id)).toEqual(['spinPulse']);
    expect((exported.bindings ?? []).map((item) => item.event)).toEqual(['drag', 'wheel', 'click']);
  });

  it('自定义 properties/actions/bindings 会写进生成结果，并自动派生 writes', async () => {
    const source = generateCodeSource({
      kind: 'beacon',
      title: '信标',
      properties: [{ id: 'intensity', label: '亮度', default: 0.4, min: 0, max: 1, step: 0.01 }],
      actions: [
        {
          id: 'flash',
          label: '闪烁',
          dur: 0.8,
          params: [{ id: 'gain', label: '增益', type: 'number', default: 2, min: 0.5, max: 4 }],
          mutations: [{ prop: 'intensity', kind: 'pulse', param: 'gain' }],
        },
      ],
      bindings: [{ event: 'click', action: 'flash' }],
    });
    expect(source).toContain('"flash"');
    expect(source).toContain('"intensity"');
    const exported = await validateGeneratedSource(source, 'beacon');
    expect(Object.keys(exported.properties ?? {})).toContain('intensity');
    expect((exported.actions ?? []).map((item) => item.id)).toEqual(['flash']);
    expect(exported.actions?.[0]?.writes).toEqual(['intensity']);
    expect(exported.bindings?.[0]).toMatchObject({ event: 'click', action: 'flash' });
  });

  it('动作引用未声明属性时在写出前就拒绝', () => {
    expect(() =>
      generateCodeSource({
        kind: 'bad-prop',
        title: '坏样本',
        actions: [{ id: 'bad', label: '坏', dur: 0.5, mutations: [{ prop: 'missing', kind: 'add', value: 1 }] }],
      }),
    ).toThrow(/missing/);
  });

  it('不认识的 mutation kind 在写出前就拒绝', () => {
    expect(() =>
      generateCodeSource({
        kind: 'weird-kind',
        title: '怪动作',
        actions: [{ id: 'weird', label: '怪', dur: 0.5, mutations: [{ prop: 'yaw', kind: 'teleport', value: 1 }] }],
      }),
    ).toThrow(/teleport/);
  });
});
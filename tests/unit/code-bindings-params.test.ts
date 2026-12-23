// 新契约单测：事件时计算绑定（drag / wheel / click resolve）、带参数动作与边界状态。
import { describe, expect, it } from 'vitest';
import type { ActionWrap, PropertyDefs } from '../../contract/types.ts';
import type { ClipInstance } from '../../contract/schema/clip-core.ts';
import { actionLabelWithParams, bakeAction, evalAction, resolveActionParams } from '../../runtime/action-wrap.ts';
import { applyEventBinding, resolveClickBinding } from '../../runtime/code-bindings.ts';
import { assertCodeActions, assertCodeBindings } from '../../runtime/interpreters/code-controls.ts';
import { evaluateCoreInstance, evaluateInstanceState } from '../../runtime/core-eval.ts';

const properties: PropertyDefs = {
  yaw: { id: 'yaw', label: '偏航', type: 'number', continuous: true, default: 0, min: -60, max: 60, writable: true, exposed: true },
  zoom: { id: 'zoom', label: '缩放', type: 'number', continuous: true, default: 1, min: 0.6, max: 1.9, writable: true, exposed: true },
  focusMix: { id: 'focusMix', label: '聚焦混合', type: 'number', continuous: true, default: 0, min: 0, max: 1, writable: true, exposed: false },
};

const selectAction: ActionWrap = {
  id: 'select',
  label: '聚焦节点',
  dur: 1,
  lockDur: false,
  params: [{
    id: 'target',
    label: '目标',
    type: 'choice',
    default: 'a',
    options: [{ value: 'a', label: '节点 A' }, { value: 'b', label: '节点 B' }],
  }],
  writes: ['zoom', 'focusMix'],
  expr: (t, base, params) => ({
    zoom: (base.zoom ?? 1) + (params.target === 'b' ? t : 0),
    focusMix: t,
  }),
};

const clearAction: ActionWrap = {
  id: 'clear',
  label: '回到全览',
  dur: 0.5,
  lockDur: false,
  writes: ['focusMix'],
  expr: (_t, base) => ({ focusMix: Math.min(0, base.focusMix ?? 0) }),
};

describe('事件时计算绑定', () => {
  it('加载期校验 apply / resolve，并保留合法计算绑定', () => {
    const bindings = assertCodeBindings([
      { event: 'drag', apply: () => ({ yaw: 1 }) },
      { event: 'wheel', apply: () => ({ zoom: 1 }) },
      { event: 'click', resolve: () => ({ action: 'select', params: { target: 'a' } }) },
    ], '测试', properties);
    expect(bindings.map((item) => item.event)).toEqual(['drag', 'wheel', 'click']);
    expect(() => assertCodeBindings([{ event: 'wheel', props: { zoom: { scale: 1 } } }], '测试', properties)).toThrow(/不能写 props/);
    expect(() => assertCodeBindings([{ event: 'click', action: 'select', resolve: () => null }], '测试', properties)).toThrow(/二选一/);
  });

  it('drag / wheel 当场返回补丁：校验属性并夹到声明范围', () => {
    const wheel = { event: 'wheel' as const, target: 'self' as const, apply: () => ({ zoom: 9 }) };
    const next = applyEventBinding(wheel, { deltaY: -100, deltaX: 0, x: 0, y: 0, w: 100, h: 100 },
      { props: { zoom: 1 }, box: { x: 0, y: 0, w: 100, h: 100 }, state: {} }, properties);
    expect(next).toEqual({ zoom: 1.9 });
    const drag = { event: 'drag' as const, target: 'self' as const, apply: () => ({ yaw: -999, zoom: 1.3 }) };
    expect(applyEventBinding(drag, { dx: 1, dy: 1, x: 0, y: 0, w: 100, h: 100 },
      { props: { zoom: 1 }, box: { x: 0, y: 0, w: 100, h: 100 }, state: {} }, properties))
      .toEqual({ zoom: 1.3, yaw: -60 });
    const bad = { event: 'drag' as const, target: 'self' as const, apply: () => ({ nope: 1 }) };
    expect(() => applyEventBinding(bad, { dx: 1, dy: 0, x: 0, y: 0, w: 100, h: 100 },
      { props: {}, box: { x: 0, y: 0, w: 100, h: 100 }, state: {} }, properties)).toThrow(/未声明/);
  });

  it('click resolve 当场给出动作与参数，null 表示不触发', () => {
    const click = { event: 'click' as const, target: 'self' as const, resolve: (event: { x: number }) => (event.x > 0 ? { action: 'select', params: { target: 'b' } } : null) };
    const ctx = { props: {}, box: { x: 0, y: 0, w: 100, h: 100 }, state: {} };
    expect(resolveClickBinding(click, { x: 10, y: 0, w: 100, h: 100 }, ctx)).toEqual({ action: 'select', params: { target: 'b' } });
    expect(resolveClickBinding(click, { x: -10, y: 0, w: 100, h: 100 }, ctx)).toBeNull();
    const bad = { event: 'click' as const, target: 'self' as const, resolve: () => ({ action: '' }) };
    expect(() => resolveClickBinding(bad, { x: 0, y: 0, w: 100, h: 100 }, ctx)).toThrow(/非空动作 id/);
  });
});

describe('带参数动作与边界状态', () => {
  it('参数按声明填默认 / 校验，label 追加多选项目标', () => {
    expect(resolveActionParams(selectAction)).toEqual({ target: 'a' });
    expect(resolveActionParams(selectAction, { target: 'b' })).toEqual({ target: 'b' });
    expect(() => resolveActionParams(selectAction, { nope: 'x' })).toThrow(/不认识参数/);
    expect(() => resolveActionParams(selectAction, { target: 'c' })).toThrow(/options/);
    expect(actionLabelWithParams(selectAction, { target: 'b' })).toBe('聚焦节点 · 节点 B');
    expect(actionLabelWithParams(clearAction, {})).toBe('回到全览');
  });

  it('烘焙和求值都消费参数；动作声明的 params 校验生效', () => {
    const base = { zoom: 1, focusMix: 0 };
    expect(evalAction(selectAction, 0.5, base, { target: 'b' })).toEqual({ zoom: 1.5, focusMix: 0.5 });
    const baked = bakeAction(selectAction, base, 10, 0.4, { target: 'b' });
    expect(baked.tracks.zoom?.map((key) => key.v)).toEqual([1, 1.25, 1.5, 1.75, 2]);
    expect(() => assertCodeActions([{ id: 'x', label: 'x', dur: 1, writes: ['zoom'], expr: () => ({ zoom: 1 }),
      params: [{ id: 'p', label: 'p', type: 'choice', default: 'missing', options: [{ value: 'a', label: 'A' }] }] }], '测试', properties))
      .toThrow(/default 必须是 options/);
  });

  it('边界状态取 localT 之前最近一个带 params 的动作块，无参动作不改变状态', () => {
    const instance = {
      id: 'x', proto: 'p', existence: { at: 0, dur: 8 }, placement: { x: 0, y: 0, rot: 0, scale: 1 },
      actionBlocks: [
        { id: 'b1', actionId: 'select', label: '聚焦节点 · 节点 B', at: 1, dur: 1, params: { target: 'b' }, writes: ['zoom'] },
        { id: 'b2', actionId: 'clear', label: '回到全览', at: 4, dur: 0.5, writes: ['focusMix'] },
      ],
    } as unknown as ClipInstance;
    expect(evaluateInstanceState(instance, 0.5)).toEqual({});
    expect(evaluateInstanceState(instance, 1)).toEqual({ target: 'b' });
    expect(evaluateInstanceState(instance, 4.5)).toEqual({ target: 'b' });
    expect(evaluateCoreInstance(instance, 2.5)?.state).toEqual({ target: 'b' });
  });
});
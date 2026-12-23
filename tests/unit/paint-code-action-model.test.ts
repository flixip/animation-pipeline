// 绘画区动作包装编辑器模型：全局帧快照（一帧记录全部属性）+ 保存成剪辑区可消费的关键帧轨道。
import { describe, expect, it } from 'vitest';
import type { CustomActionDef } from '../../contract/schema/custom-actions.ts';
import { PrototypeSchema } from '../../contract/schema/index.ts';
import type { Material } from '../../contract/types.ts';
import { validate } from '../../contract/validate.ts';
import { bakeAction, evalAction } from '../../runtime/action-wrap.ts';
import { createCode } from '../../runtime/interpreters/code.ts';
import {
  buildDef, editablePropsOf, initActionEditor, reduceActionEditor, sampleFrames,
} from '../../host/paint/code/paint-code-action-model.ts';
import type { ActionEditorState } from '../../host/paint/code/paint-code-action-model.ts';

const prop = (label: string, extra: Record<string, unknown> = {}) => ({
  label, default: 0, continuous: true, exposed: true, writable: true, ...extra,
});

const material = {
  properties: {
    yaw: prop('偏航（度）', { default: 31.5, min: -360, max: 360, step: 1, unit: 'deg' }),
    pitch: prop('俯仰', { default: -6.9, min: -90, max: 90, unit: 'deg' }),
    zoom: prop('缩放', { default: 1, min: 0.2, max: 3 }),
    x: prop('X 位移', { default: 0, min: -200, max: 200, unit: 'px' }),
    mode: { label: '离散', default: 0, continuous: false, exposed: true, writable: true },
    hidden: prop('内部', { default: 5, exposed: false }),
    locked: { label: '只读', default: 2, continuous: true, exposed: true, writable: false },
  },
} as unknown as Material;

const current = { yaw: 31.5, pitch: -6.9, zoom: 1, x: 0 };

const runtimeProps = {
  yaw: { label: '偏航', default: 31.5, min: -360, max: 360, unit: 'deg' },
  pitch: { label: '俯仰', default: -6.9, min: -90, max: 90, unit: 'deg' },
  zoom: { label: '缩放', default: 1, min: 0.2, max: 3 },
  x: { label: 'X 位移', default: 0, min: -200, max: 200, unit: 'px' },
};

const edit = (state: ActionEditorState, action: Parameters<typeof reduceActionEditor>[1]): ActionEditorState =>
  reduceActionEditor(state, action);

const threeFrameState = (): ActionEditorState => {
  let state = initActionEditor(null, material, current);
  state = edit(state, { type: 'label', value: '摆头' });
  const first = state.frames[0]!;
  state = edit(state, { type: 'setFrameValue', frameId: first.id, prop: 'yaw', v: '0' });
  state = edit(state, { type: 'seek', t: 1 });
  state = edit(state, { type: 'addFrame', t: 1, live: { yaw: 120, pitch: -6.9, zoom: 1, x: 40 } });
  state = edit(state, { type: 'seek', t: 0.5 });
  state = edit(state, { type: 'addFrame', t: 0.5, live: { yaw: 100, pitch: -6.9, zoom: 1.2, x: 20 } });
  return state;
};

describe('绘画区动作模型 · 全局帧快照', () => {
  it('可编辑属性只取外显可写连续属性；旧包装引用过的只读连续属性仍保留', () => {
    expect(editablePropsOf(material, null).map(([id]) => id)).toEqual(['yaw', 'pitch', 'zoom', 'x']);
    const legacy: CustomActionDef = {
      id: 'old', label: '旧', dur: 1, lockDur: false, easing: 'linear', tracks: [{ prop: 'locked', from: 0, to: 1 }],
    };
    expect(editablePropsOf(material, legacy).map(([id]) => id)).toEqual(['yaw', 'pitch', 'zoom', 'x', 'locked']);
  });

  it('新建包装只有 t=0 一帧，记录全部可编辑属性的当前值', () => {
    const state = initActionEditor(null, material, current);
    expect(state.frames).toHaveLength(1);
    expect(state.frames[0]!.t).toBe(0);
    expect(state.frames[0]!.values).toEqual({ yaw: '31.5', pitch: '-6.9', zoom: '1', x: '0' });
    expect(state.selectedFrameId).toBe(state.frames[0]!.id);
    expect(state.playhead).toBe(0);
  });

  it('任意时刻打帧都记录全部属性（live 快照），不是按属性轨道打帧', () => {
    const state = threeFrameState();
    expect(state.frames.map((frame) => frame.t)).toEqual([0, 0.5, 1]);
    expect(state.frames[0]!.values).toEqual({ yaw: '0', pitch: '-6.9', zoom: '1', x: '0' });
    expect(state.frames[1]!.values).toEqual({ yaw: '100', pitch: '-6.9', zoom: '1.2', x: '20' });
    expect(state.frames[2]!.values).toEqual({ yaw: '120', pitch: '-6.9', zoom: '1', x: '40' });
    expect(state.selectedFrameId).toBe(state.frames[1]!.id);
    expect(state.playhead).toBe(0.5);
  });

  it('同一时间重复打帧被拒并选中已有帧；删到只剩一帧被拒', () => {
    let state = threeFrameState();
    const dup = edit(state, { type: 'addFrame', t: 0.5, live: { yaw: 9 } });
    expect(dup.error).toContain('0.5s 已有帧');
    expect(dup.frames).toHaveLength(3);
    expect(dup.selectedFrameId).toBe(dup.frames[1]!.id);

    const single = initActionEditor(null, material, current);
    const kept = edit(single, { type: 'deleteFrame', frameId: single.frames[0]!.id });
    expect(kept.error).toBe('至少要保留一个关键帧');
    expect(kept.frames).toHaveLength(1);

    state = edit(state, { type: 'selectFrame', frameId: state.frames[1]!.id });
    const removed = edit(state, { type: 'deleteFrame', frameId: state.selectedFrameId! });
    expect(removed.frames.map((frame) => frame.t)).toEqual([0, 1]);
    expect(removed.selectedFrameId).toBe(removed.frames[1]!.id);
    expect(removed.playhead).toBe(1);
  });

  it('拖帧在相邻帧之间夹取，不跨帧；改选中帧属性值会推进预览 tick', () => {
    let state = threeFrameState();
    const mid = state.frames[1]!;
    state = edit(state, { type: 'moveFrame', frameId: mid.id, t: -5 });
    expect(state.frames[1]!.t).toBe(0.01);
    state = edit(state, { type: 'moveFrame', frameId: mid.id, t: 5 });
    expect(state.frames[1]!.t).toBe(0.99);
    state = edit(state, { type: 'moveFrame', frameId: mid.id, t: 0.5 });
    expect(state.frames[1]!.t).toBe(0.5);
    const tick = state.previewTick;
    state = edit(state, { type: 'setFrameValue', frameId: mid.id, prop: 'pitch', v: '-20' });
    expect(state.previewTick).toBe(tick + 1);
    expect(state.frames[1]!.values.pitch).toBe('-20');
  });

  it('选中帧时属性面板改值同步回该帧；播放头离开后 syncLive 不改帧', () => {
    let state = threeFrameState();
    const tick = state.previewTick;
    const synced = edit(state, { type: 'syncLive', values: { yaw: 88, pitch: -10, extra: 9 } });
    expect(synced.frames[1]!.values.yaw).toBe('88');
    expect(synced.frames[1]!.values.pitch).toBe('-10');
    expect(synced.frames[0]!.values.yaw).toBe('0');
    expect('extra' in synced.frames[1]!.values).toBe(false);
    expect(synced.previewTick).toBe(tick);
    state = edit(state, { type: 'seek', t: 0.3 });
    const away = edit(state, { type: 'syncLive', values: { yaw: 5 } });
    expect(away).toBe(state);
    expect(away.frames[1]!.values.yaw).toBe('100');
  });

  it('改时长按比例缩放全部帧时间，非法或非正输入不生效', () => {
    let state = threeFrameState();
    state = edit(state, { type: 'dur', text: '2' });
    expect(state.dur).toBe(2);
    expect(state.frames.map((frame) => frame.t)).toEqual([0, 1, 2]);
    const bad = edit(state, { type: 'dur', text: '0' });
    expect(bad.dur).toBe(2);
    expect(bad.durText).toBe('0');
    const nan = edit(state, { type: 'dur', text: 'abc' });
    expect(nan.dur).toBe(2);
  });

  it('sampleFrames 按曲线插值整帧属性；inOut 四分点走缓入缓出', () => {
    const state = threeFrameState();
    expect(sampleFrames(state.frames, 'yaw', 0.25, 'linear')).toBe(50);
    expect(sampleFrames(state.frames, 'x', 0.75, 'linear')).toBe(30);
    const eased = sampleFrames(state.frames, 'yaw', 0.25, 'inOut');
    expect(eased).toBeCloseTo(100 * (0.5 - 0.5 * Math.cos(Math.PI * 0.5)), 4);
    expect(sampleFrames(state.frames, 'x', 2, 'linear')).toBe(40);
    expect(Number.isNaN(sampleFrames(state.frames, 'missing', 0, 'linear'))).toBe(true);
  });
});

describe('绘画区动作模型 · 保存与剪辑区消费', () => {
  it('保存时所有连续属性轨道使用同一组全局帧时间，值来自各帧快照', () => {
    const state = threeFrameState();
    const props = editablePropsOf(material, null);
    const built = buildDef(state, props, 'custom-1');
    expect(built.error).toBeUndefined();
    const def = built.def!;
    expect(def).toMatchObject({ id: 'custom-1', label: '摆头', dur: 1, lockDur: false, easing: 'linear' });
    expect(def.tracks.map((track) => track.prop)).toEqual(['yaw', 'pitch', 'zoom', 'x']);
    for (const track of def.tracks) expect(track.keys?.map((key) => key.t)).toEqual([0, 0.5, 1]);
    expect(def.tracks.find((track) => track.prop === 'yaw')?.keys?.map((key) => key.v)).toEqual([0, 100, 120]);
    expect(def.tracks.find((track) => track.prop === 'zoom')?.keys?.map((key) => key.v)).toEqual([1, 1.2, 1]);
    expect(def.tracks.find((track) => track.prop === 'x')?.keys?.map((key) => key.v)).toEqual([0, 20, 40]);
  });

  it('保存结果通过 proto schema 校验，并在运行时编译为剪辑区可直接烘焙的动作', () => {
    const def = buildDef(threeFrameState(), editablePropsOf(material, null), 'custom-1').def!;
    const raw = {
      kind: 'cube-pilot', engine: 'code', file: 'prototypes/cube-pilot/code.js', spec: {}, customActions: [def],
    };
    const parsed = validate(PrototypeSchema, raw, 'prototypes/cube-pilot/proto.json');
    expect(parsed.ok, parsed.ok ? '' : JSON.stringify(parsed.errors)).toBe(true);
    if (!parsed.ok || parsed.data.engine !== 'code') throw new Error('夹具不是 code 原型');
    const action = createCode(parsed.data, { draw: () => {}, properties: runtimeProps }).actions[0]!;
    expect(action.writes).toEqual(['yaw', 'pitch', 'zoom', 'x']);
    expect(action.lockDur).toBe(false);
    expect(evalAction(action, 0.25, {}).yaw).toBe(50);
    expect(evalAction(action, 0.25, {}).zoom).toBeCloseTo(1.1, 6);
    expect(evalAction(action, 0.25, {}).x).toBe(10);
    expect(evalAction(action, 0.5, {}).yaw).toBe(100);
    const bake = bakeAction(action, { yaw: 0, pitch: -6.9, zoom: 1, x: 0 }, 4);
    expect(bake.frames).toBe(5);
    expect(bake.tracks.yaw?.map((key) => key.v)).toEqual([0, 50, 100, 110, 120]);
    expect(bake.tracks.x?.map((key) => key.v)).toEqual([0, 10, 20, 30, 40]);
  });

  it('旧 from/to 包装打开时折算为 0s 和 dur 两帧完整快照，保存后所有属性同样带同组时间', () => {
    const legacy: CustomActionDef = {
      id: 'old', label: '111', dur: 1, lockDur: true, easing: 'linear',
      tracks: [{ prop: 'yaw', from: 0, to: 11 }],
    };
    const state = initActionEditor(legacy, material, current);
    expect(state.frames.map((frame) => frame.t)).toEqual([0, 1]);
    expect(state.frames[0]!.values).toEqual({ yaw: '0', pitch: '-6.9', zoom: '1', x: '0' });
    expect(state.frames[1]!.values).toEqual({ yaw: '11', pitch: '-6.9', zoom: '1', x: '0' });
    const def = buildDef(state, editablePropsOf(material, legacy), 'old').def!;
    expect(def.lockDur).toBe(false);
    expect(def.tracks.map((track) => track.prop)).toEqual(['yaw', 'pitch', 'zoom', 'x']);
    for (const track of def.tracks) expect(track.keys?.map((key) => key.t)).toEqual([0, 1]);
    expect(def.tracks.find((track) => track.prop === 'pitch')?.keys?.map((key) => key.v)).toEqual([-6.9, -6.9]);
  });

  it('旧包装混有 keys 与新式 from/to 轨道时，帧时间取并集并补上 dur', () => {
    const mixed: CustomActionDef = {
      id: 'mix', label: '混', dur: 1, lockDur: false, easing: 'linear',
      tracks: [
        { prop: 'yaw', keys: [{ t: 0, v: 0 }, { t: 0.4, v: 4 }] },
        { prop: 'pitch', from: 0, to: 10 },
      ],
    };
    const state = initActionEditor(mixed, material, current);
    expect(state.frames.map((frame) => frame.t)).toEqual([0, 0.4, 1]);
    expect(state.frames[1]!.values).toEqual({ yaw: '4', pitch: '4', zoom: '1', x: '0' });
    expect(state.frames[2]!.values).toEqual({ yaw: '4', pitch: '10', zoom: '1', x: '0' });
  });

  it('保存校验：缺名称、非数字帧值、无连续属性都返回错误', () => {
    const state = threeFrameState();
    const props = editablePropsOf(material, null);
    expect(buildDef({ ...state, label: '  ' }, props, 'x').error).toBe('给这个包装起个名字');
    const badValue = edit(state, { type: 'setFrameValue', frameId: state.frames[1]!.id, prop: 'yaw', v: '' });
    expect(buildDef(badValue, props, 'x').error).toContain('「偏航」的 0.5s 帧值要填数字');
    expect(buildDef({ ...state, dur: 0 }, props, 'x').error).toBe('时长必须是大于 0 的数');
    expect(buildDef(state, [], 'x').error).toBe('没有可写的连续属性');
  });
});
// ClipStage 点选命中纯函数：字幕优先、z 序倒序、普通实例反投影局部包围盒、字幕不参与普通命中。
import { describe, expect, it } from 'vitest';
import type { ClipInstance, CoreText, CoreTransform } from '../../contract/schema/clip-core.ts';
import type { CoreInstanceState } from '../../runtime/core-eval.ts';
import { subtitleScreenRectOf } from '../../host/clip/clip-draw.ts';
import { hitStageAt } from '../../host/clip/clip-stage-hit.ts';
import type { StageHitGeometry } from '../../host/clip/clip-stage-hit.ts';

const base: CoreTransform = { x: 0, y: 0, rot: 0, scale: 1 };

function state(id: string, transform: Partial<CoreTransform> = {}): CoreInstanceState {
  return { id, proto: 'rigidtex', base: { ...base, ...transform }, pose: {}, alpha: 1, props: {}, localT: 0 };
}

function instance(id: string, proto = 'rigidtex', extra: Partial<ClipInstance> = {}): ClipInstance {
  return {
    id,
    proto,
    existence: { at: 0, dur: 5 },
    placement: base,
    ...extra,
  };
}

function mapOf(...items: ClipInstance[]): Map<string, ClipInstance> {
  return new Map(items.map((item) => [item.id, item] as const));
}

const geometry: StageHitGeometry = { box: { x: 0, y: 0, w: 100, h: 100 }, center: { x: 50, y: 50 } };
const constantGeometry = (): StageHitGeometry => geometry;
const view = { scale: 2, ox: 10, oy: 20 };
const outputView = { scale: 0.5, ox: 10, oy: 20 };

function textOf(subtitle: boolean): CoreText {
  return {
    content: '字幕',
    fontSize: 24,
    color: '#fff',
    weight: 'normal',
    lineHeight: 1.2,
    align: 'center',
    vertical: 'middle',
    width: 200,
    minHeight: 40,
    subtitle,
  };
}

describe('hitStageAt · 普通实例命中', () => {
  it('按 view 反投影到实例局部盒：盒内命中、盒外不命中', () => {
    // base x/y = 50,50 → 局部盒 0..100 的世界盒 0..100 → 屏幕 x 10..210 / y 20..220
    const states = [state('a', { x: 50, y: 50 })];
    expect(
      hitStageAt({
        point: { x: 15, y: 25 },
        states,
        instanceById: mapOf(instance('a')),
        view,
        outputView,
        outW: 1920,
        outH: 1080,
        geometryOf: constantGeometry,
      }),
    ).toBe('a');
    expect(
      hitStageAt({
        point: { x: 5, y: 5 },
        states,
        instanceById: mapOf(instance('a')),
        view,
        outputView,
        outW: 1920,
        outH: 1080,
        geometryOf: constantGeometry,
      }),
    ).toBeNull();
  });

  it('多个重叠时从最前层（states 末尾）往回找', () => {
    const states = [state('back'), state('front')];
    expect(
      hitStageAt({
        point: { x: 100, y: 100 },
        states,
        instanceById: mapOf(instance('back'), instance('front')),
        view,
        outputView,
        outW: 1920,
        outH: 1080,
        geometryOf: constantGeometry,
      }),
    ).toBe('front');
  });

  it('实例的 base 变换（平移/缩放）参与反投影；geometryOf 为 null 跳过', () => {
    const states = [state('a', { x: 200, y: 100, scale: 2 })];
    const instanceById = mapOf(instance('a'));
    // base x=200,y=100: world box center at x,y? geometryOf center 50,50 => box world x=200+(0-50)*2=100..300, y=100+(0-50)*2=0..200
    // screen x=10+100*2=210..610, y=20+0*2=20..420
    expect(
      hitStageAt({
        point: { x: 211, y: 21 },
        states,
        instanceById,
        view,
        outputView,
        outW: 1920,
        outH: 1080,
        geometryOf: constantGeometry,
      }),
    ).toBe('a');
    expect(
      hitStageAt({
        point: { x: 100, y: 100 },
        states,
        instanceById,
        view,
        outputView,
        outW: 1920,
        outH: 1080,
        geometryOf: () => null,
      }),
    ).toBeNull();
  });
});

describe('hitStageAt · 字幕优先与排除', () => {
  const subtitleInstance = instance('sub', '', { text: textOf(true) });
  const rect = subtitleScreenRectOf(subtitleInstance.text!, outputView, 1920, 1080);
  const center = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };

  it('字幕 HUD 先测：即使普通实例更靠前且覆盖同一点，也优先命中字幕', () => {
    const states = [state('sub'), state('normal', { x: 960, y: 540 })];
    expect(
      hitStageAt({
        point: center,
        states,
        instanceById: mapOf(subtitleInstance, instance('normal')),
        view: { scale: 1, ox: 0, oy: 0 },
        outputView,
        outW: 1920,
        outH: 1080,
        geometryOf: () => ({ box: { x: -2000, y: -2000, w: 4000, h: 4000 }, center: { x: 0, y: 0 } }),
      }),
    ).toBe('sub');
  });

  it('两个字幕重叠时按 z 序取最前层', () => {
    const sub2 = instance('sub2', '', { text: textOf(true) });
    expect(
      hitStageAt({
        point: center,
        states: [state('sub'), state('sub2')],
        instanceById: mapOf(subtitleInstance, sub2),
        view: { scale: 1, ox: 0, oy: 0 },
        outputView,
        outW: 1920,
        outH: 1080,
        geometryOf: constantGeometry,
      }),
    ).toBe('sub2');
  });

  it('字幕不参与普通世界几何命中（字幕框外、但在其世界盒内 → null）', () => {
    const states = [state('sub', { x: 0, y: 0 })];
    expect(
      hitStageAt({
        point: { x: 30, y: 40 }, // 世界盒屏幕 10..210 / 20..220 内，但字幕 HUD 框在底部
        states,
        instanceById: mapOf(subtitleInstance),
        view,
        outputView,
        outW: 1920,
        outH: 1080,
        geometryOf: constantGeometry,
      }),
    ).toBeNull();
  });
});
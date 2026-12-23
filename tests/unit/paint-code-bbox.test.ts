// 程序化实例 bbox 的屏幕命中与对象拖拽纯数学：四角缩放 / 旋转手柄 / Shift 吸附 / 中心缩放。
import { describe, expect, it } from 'vitest';
import { bboxScreenPoints, dragObjectTransform, hitBbox, rotateHandlePoint } from '../../host/paint/code/paint-code-bbox';
import type { PaintCodeObjectState } from '../../host/paint/code/paint-code-object';

const box = { x: -100, y: -50, w: 200, h: 100 };
const cam = { scale: 1, ox: 0, oy: 0 };
const obj: PaintCodeObjectState = { x: 300, y: 200, rot: 0, scale: 1 };

describe('bbox 屏幕几何与命中', () => {
  it('四角按 nw → ne → se → sw 排列，旋转手柄在上边中点上方 26px', () => {
    const pts = bboxScreenPoints(box, obj, cam);
    expect(pts).toEqual([
      { x: 200, y: 150 }, { x: 400, y: 150 }, { x: 400, y: 250 }, { x: 200, y: 250 },
    ]);
    expect(rotateHandlePoint(box, obj, cam)).toEqual({ x: 300, y: 124 });
  });

  it('未选中只返回 body / outside；选中后四角与旋转圆点可命中', () => {
    const nw = bboxScreenPoints(box, obj, cam)[0]!;
    expect(hitBbox({ x: 300, y: 200 }, box, obj, cam, false)).toBe('body');
    expect(hitBbox(nw, box, obj, cam, false)).toBe('body');
    expect(hitBbox({ x: 10, y: 10 }, box, obj, cam, true)).toBe('outside');
    expect(hitBbox(nw, box, obj, cam, true)).toBe('nw');
    expect(hitBbox({ x: 300, y: 124 }, box, obj, cam, true)).toBe('rotate');
  });

  it('旋转后的 bbox 仍按逆变换判断命中', () => {
    const rotated: PaintCodeObjectState = { ...obj, rot: 90 };
    const pts = bboxScreenPoints(box, rotated, cam);
    // 旋转 90° 后 bbox 变成 100×200，四角分别是 (200,300) (200,100) (400,100) (400,300)。
    expect(hitBbox(pts[0]!, box, rotated, cam, true)).toBe('nw');
    expect(hitBbox({ x: 300, y: 200 }, box, rotated, cam, true)).toBe('body');
    expect(hitBbox({ x: 190, y: 200 }, box, rotated, cam, true)).toBe('outside');
  });
});

describe('dragObjectTransform', () => {
  it('move 平移中心；scale 以中心为锚点等比缩放且 x/y 不变', () => {
    const moved = dragObjectTransform('move', obj, { x: 300, y: 200 }, { x: 350, y: 220 }, false);
    expect(moved).toEqual({ x: 350, y: 220, rot: 0, scale: 1 });
    const scaled = dragObjectTransform('scale', obj, { x: 400, y: 200 }, { x: 500, y: 200 }, false);
    expect(scaled.scale).toBeCloseTo(2, 6);
    expect(scaled.x).toBe(300);
    expect(scaled.y).toBe(200);
  });

  it('rotate 绕中心旋转；Shift 吸附 15°', () => {
    const quarter = dragObjectTransform('rotate', obj, { x: 400, y: 200 }, { x: 300, y: 300 }, false);
    expect(quarter.rot).toBeCloseTo(90, 6);
    expect(quarter.x).toBe(300);
    const snapped = dragObjectTransform('rotate', obj, { x: 400, y: 200 }, { x: 400, y: 206 }, true);
    expect(snapped.rot % 15).toBe(0);
  });
});
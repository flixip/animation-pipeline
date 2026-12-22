// 时间轴换算：块宽严格等于时长 × pps（没有最短宽度垫宽），刻度与适配也是纯函数。
import { describe, expect, it } from 'vitest';
import {
  blockOf,
  drawOrigin,
  fitOf,
  fitToBox,
  projectPoint,
  tOf,
  tickStepFor,
  ticksOf,
  unprojectPoint,
  worldBoxOf,
  xOf,
  zoomAt,
} from '../../host/clip/clip-scale';
import { emptyClip } from '../support/fixtures';

const clipOf = () =>
  emptyClip('intro', 6);

describe('blockOf · 块宽就是时间', () => {
  it('宽 = 时长 × pps，左缘 = 起点 × pps，两端渐变各自按秒换算', () => {
    const clip = clipOf();
    const instance = {
      id: 'card',
      proto: 'card',
      existence: { at: 1, dur: 2.5, enter: { dur: 0.5 }, exit: { dur: 1 } },
      placement: { x: 0, y: 0, rot: 0, scale: 1 },
    };
    const geo = blockOf(instance, 100);
    expect(geo.left).toBe(100);
    expect(geo.width).toBe(250);
    expect(geo.enterW).toBe(50);
    expect(geo.exitW).toBe(100);
    expect(clip.instances).toEqual([]);
  });

  it('关键帧位置 = 局部时刻 × pps（相对块左缘，不随块移动而变）', () => {
    const geo = blockOf(
      {
        id: 'card',
        proto: 'card',
        existence: { at: 2, dur: 4 },
        placement: { x: 0, y: 0, rot: 0, scale: 1 },
        motion: { base: { x: [{ t: 0, v: 0 }, { t: 1.5, v: 300 }] } },
      },
      80,
    );
    expect(geo.keyTimes).toEqual([0, 1.5]);
    expect(geo.keys).toEqual([0, 120]);
    expect(geo.width).toBe(320);
  });
});

describe('刻度 / 适配 / 点换算', () => {
  it('刻度步长保证相邻标签 ≥ 56px，末条补到片段时长', () => {
    expect(tickStepFor(100)).toBe(1);
    expect(tickStepFor(45)).toBe(2);
    expect(tickStepFor(3.3)).toBe(30);
    expect(ticksOf(2.5, 1)).toEqual([0, 1, 2, 2.5]);
    expect(ticksOf(0, 1)).toEqual([0]);
  });

  it('xOf / tOf 互逆', () => {
    expect(xOf(1.25, 80)).toBeCloseTo(100, 9);
    expect(tOf(100, 80)).toBeCloseTo(1.25, 9);
  });

  it('fitOf 等比塞进画布并居中', () => {
    const fit = fitOf(1000, 600, 1920, 1080, 20);
    expect(fit.scale).toBeCloseTo(Math.min(960 / 1920, 560 / 1080), 9);
    expect(fit.ox).toBeCloseTo((1000 - 1920 * fit.scale) / 2, 9);
  });

  it('projectPoint 与 unprojectPoint 互逆（含旋转与缩放，绕包围盒中心）', () => {
    const view = { scale: 0.5, ox: 30, oy: 40 };
    const base = { x: 100, y: 50, rot: 30, scale: 1.4 };
    const center = { x: 160, y: 100 };
    const point = { x: 12, y: -8 };
    const screen = projectPoint(point, base, center, view);
    const back = unprojectPoint(screen, base, center, view);
    expect(back.x).toBeCloseTo(point.x, 9);
    expect(back.y).toBeCloseTo(point.y, 9);
    // 中心点永远落到基础位置
    const atCenter = projectPoint(center, base, center, view);
    expect(atCenter.x).toBeCloseTo(view.ox + base.x * view.scale, 9);
    expect(atCenter.y).toBeCloseTo(view.oy + base.y * view.scale, 9);
  });

  it('zoomAt：锚点下的世界点缩放前后不动，scale 夹在 [min,max]', () => {
    const view = { scale: 1, ox: 10, oy: 20 };
    const next = zoomAt(view, 110, 70, 2);
    expect(next.scale).toBe(2);
    expect(next.ox).toBeCloseTo(-90, 9);
    expect(next.oy).toBeCloseTo(-30, 9);
    const clamped = zoomAt(view, 110, 70, 1000, 0.01, 24);
    expect(clamped.scale).toBe(24);
  });

  it('fitToBox：把包围盒放大居中、四周留 pad，中心落到画布中心', () => {
    const box = { x: 100, y: 50, w: 200, h: 100 };
    const view = fitToBox(box, 1000, 600, 50);
    expect(view.scale).toBeCloseTo(4.5, 9);
    const cx = view.ox + (box.x + box.w / 2) * view.scale;
    const cy = view.oy + (box.y + box.h / 2) * view.scale;
    expect(cx).toBeCloseTo(500, 9);
    expect(cy).toBeCloseTo(300, 9);
  });

  it('drawOrigin：喂给 drawFig(at) 后与 projectPoint 绕中心的结果一致', () => {
    const center = { x: 160, y: 100 };
    const base = { x: 900, y: 500, rot: 35, scale: 1.3 };
    const view = { scale: 1, ox: 0, oy: 0 };
    const point = { x: 20, y: 40 };
    const at = drawOrigin(base, center);
    const rad = (base.rot * Math.PI) / 180;
    // drawFig 内部：translate(at) → scale → rotate → 画局部点
    const sx = point.x * base.scale;
    const sy = point.y * base.scale;
    const drawn = { x: at.x + sx * Math.cos(rad) - sy * Math.sin(rad), y: at.y + sx * Math.sin(rad) + sy * Math.cos(rad) };
    const expected = projectPoint(point, base, center, view);
    expect(drawn.x).toBeCloseTo(expected.x, 6);
    expect(drawn.y).toBeCloseTo(expected.y, 6);
  });

  it('worldBoxOf：绕中心旋转与缩放后的世界 AABB', () => {
    const box = { x: 0, y: 0, w: 320, h: 200 };
    const center = { x: 160, y: 100 };
    const rotated = worldBoxOf(box, { x: 100, y: 200, rot: 90, scale: 2 }, center);
    // 局部 640×400 绕中心转 90° → 世界 400×640，中心仍是 (100,200)
    expect(rotated.w).toBeCloseTo(400, 6);
    expect(rotated.h).toBeCloseTo(640, 6);
    expect(rotated.x).toBeCloseTo(-100, 6);
    expect(rotated.y).toBeCloseTo(-120, 6);
    const plain = worldBoxOf(box, { x: 960, y: 540, rot: 0, scale: 1 }, center);
    expect(plain).toEqual({ x: 800, y: 440, w: 320, h: 200 });
  });
});
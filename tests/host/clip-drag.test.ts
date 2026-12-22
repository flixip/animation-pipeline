// 时间轴拖拽的边界（纯函数）：拖块身夹取、拖左缘右端钉住、拖右缘夹取与撞关键帧拒绝、拖 ♦ 吸附与撞邻帧。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core';
import type { ClipCore } from '../../contract/schema/clip-core';
import { coreKeyTimes } from '../../contract/core-motion';
import { evaluateCoreInstance } from '../../runtime/core-eval';
import { writeCorePoseKey } from '../../host/app/core-edit';
import {
  dragExistenceLeft,
  dragExistenceMove,
  dragExistenceRight,
  dragKeyTarget,
  dragKeyTo,
  keySnapTargets,
  snapKeyTime,
} from '../../host/clip/clip-drag';
import { tickStepFor } from '../../host/clip/clip-scale';

/** card：at=1 dur=2（吃到 3s），基础 x 有 t=0 / t=1 两帧（100 → 200），片段 5s。 */
const keyedClip = (): ClipCore =>
  ClipCoreSchema.parse({
    id: 'intro',
    duration: 5,
    exit: { kind: 'cut' },
    instances: [
      {
        id: 'card',
        proto: 'card',
        existence: { at: 1, dur: 2 },
        placement: { x: 100, y: 200, rot: 0, scale: 1 },
        motion: { base: { x: [{ t: 0, v: 100 }, { t: 1, v: 200 }] } },
      },
    ],
  });

/** bare：同上位置但没有关键帧，用来看夹取边界本身。 */
const bareClip = (): ClipCore =>
  ClipCoreSchema.parse({
    id: 'intro',
    duration: 5,
    exit: { kind: 'cut' },
    instances: [{ id: 'bare', proto: 'card', existence: { at: 1, dur: 2 }, placement: { x: 0, y: 0, rot: 0, scale: 1 } }],
  });

describe('dragExistenceMove · 拖块身', () => {
  it('整段平移：关键帧相对位置不动（值跟着块走）', () => {
    const clip = keyedClip();
    const moved = dragExistenceMove(clip, clip.instances[0]!, 1.25);
    const card = moved.instances[0]!;
    expect(card.existence).toEqual({ at: 2.25, dur: 2 });
    expect(coreKeyTimes(card)).toEqual([0, 1]);
    // 局部 0.5（clip t = 2.25 + 0.5）仍是 100→200 的中点
    expect(evaluateCoreInstance(card, 2.75)?.base.x).toBe(150);
    expect(ClipCoreSchema.safeParse(moved).success).toBe(true);
    // 原 clip 不被暗改
    expect(clip.instances[0]?.existence.at).toBe(1);
  });

  it('往左拖夹在 0；往右拖过片尾自动延长 clip.duration，不夹死', () => {
    const clip = keyedClip();
    const card = clip.instances[0]!;
    expect(dragExistenceMove(clip, card, -10).instances[0]?.existence.at).toBe(0);
    const right = dragExistenceMove(clip, card, 10);
    expect(right.instances[0]?.existence).toEqual({ at: 11, dur: 2 });
    expect(right.duration).toBe(13);
    expect(ClipCoreSchema.safeParse(right).success).toBe(true);
  });
});

describe('dragExistenceLeft · 拖左缘（右端钉住）', () => {
  it('往右拖：出生时刻变大、消失时刻不动，存在时长跟着缩', () => {
    const clip = keyedClip();
    const next = dragExistenceLeft(clip, clip.instances[0]!, 0.4);
    const card = next.instances[0]!;
    expect(card.existence).toEqual({ at: 1.4, dur: 1.6 });
    expect(card.existence.at + card.existence.dur).toBeCloseTo(3, 9);
    expect(ClipCoreSchema.safeParse(next).success).toBe(true);
  });

  it('往左拖：出生时刻变小、消失时刻不动，一直能拖到 0', () => {
    const clip = keyedClip();
    const card = clip.instances[0]!;
    const half = dragExistenceLeft(clip, card, -0.5).instances[0]!;
    expect(half.existence).toEqual({ at: 0.5, dur: 2.5 });
    const far = dragExistenceLeft(clip, card, -10).instances[0]!;
    expect(far.existence).toEqual({ at: 0, dur: 3 });
  });

  it('往右拖过头：夹在 右端 - MIN_DUR；没有关键帧时 dur 最小 0.1', () => {
    const bare = bareClip();
    const edge = dragExistenceLeft(bare, bare.instances[0]!, 10).instances[0]!;
    expect(edge.existence.at).toBeCloseTo(2.9, 9);
    expect(edge.existence.dur).toBe(0.1);
    expect(ClipCoreSchema.safeParse({ ...bare, instances: [edge] }).success).toBe(true);
  });

  it('缩到把关键帧挤出存在区间：拒绝（不静默删数据）', () => {
    const clip = keyedClip(); // 关键帧最晚 t=1
    // 右端 3 → 拖到 2.5：dur 0.5 < 1，t=1 的帧被挤出
    expect(() => dragExistenceLeft(clip, clip.instances[0]!, 1.5)).toThrow(/挤出存在区间/);
  });
});

describe('dragExistenceRight · 拖右缘（只改存在时长）', () => {
  it('拉长 / 缩短都在 [MIN_DUR, …]；拖过片尾自动延长 clip.duration', () => {
    const clip = keyedClip();
    const card = clip.instances[0]!; // at=1，dur=2
    expect(dragExistenceRight(clip, card, 0.5).instances[0]?.existence).toEqual({ at: 1, dur: 2.5 });
    const long = dragExistenceRight(clip, card, 10);
    expect(long.instances[0]?.existence).toEqual({ at: 1, dur: 12 });
    expect(long.duration).toBe(13);
    expect(ClipCoreSchema.safeParse(long).success).toBe(true);
    // 缩到 1.5：关键帧 t=1 还在区间内（贴近边界）
    expect(dragExistenceRight(clip, card, -0.5).instances[0]?.existence.dur).toBe(1.5);
    // 缩到 1.0 = 关键帧 t=1 刚好贴边：合法
    expect(dragExistenceRight(clip, card, -1).instances[0]?.existence.dur).toBe(1);
  });

  it('缩过关键帧 / 缩过渐入：拒绝', () => {
    const clip = keyedClip();
    const card = clip.instances[0]!;
    expect(() => dragExistenceRight(clip, card, -1.1)).toThrow(/挤出存在区间/);

    const bare = bareClip();
    const faded = ClipCoreSchema.parse({
      ...bare,
      instances: [{ ...bare.instances[0], existence: { at: 1, dur: 2, enter: { dur: 0.8 } } }],
    });
    const inst = faded.instances[0]!;
    // dur 2 → 0.8：渐入 0.8 刚好贴边，合法
    expect(dragExistenceRight(faded, inst, -1.2).instances[0]?.existence.dur).toBe(0.8);
    // dur → 0.7：渐入 0.8 超过新的存在时长
    expect(() => dragExistenceRight(faded, inst, -1.3)).toThrow(/渐入时长 0\.8s 超过了新的存在时长/);
  });

  it('没有关键帧时能一路缩到 MIN_DUR = 0.1', () => {
    const bare = bareClip();
    const edge = dragExistenceRight(bare, bare.instances[0]!, -10).instances[0]!;
    expect(edge.existence).toEqual({ at: 1, dur: 0.1 });
  });
});

describe('拖 ♦ 的吸附 · keySnapTargets / snapKeyTime / dragKeyTarget', () => {
  it('候选 = 块两端 0 / dur + 标尺刻度落进块内的时刻（局部秒）', () => {
    // at=1 dur=2、标尺 1s 一格：刻度 2s→局部 1 吸进来；3s→局部 2 就是右端，不重复；4s 以后在块外
    expect(keySnapTargets(1, 2, 5, 1)).toEqual([0, 2, 1]);
    // 标尺步长变细（0.5s 一格）：块内的 1.5s → 局部 0.5、2s → 1、2.5s → 1.5
    expect(keySnapTargets(1, 2, 5, 0.5)).toEqual([0, 2, 0.5, 1, 1.5]);
  });

  it('吸附半径按像素算（KEY_SNAP_PX = 6）：90pps 下 0.05s = 4.5px 吸上，0.1s = 9px 不吸', () => {
    const targets = [0, 2, 1];
    expect(snapKeyTime(1.05, targets, 90)).toBe(1);
    expect(snapKeyTime(1.1, targets, 90)).toBe(1.1);
    // 放大到 300pps：0.019s = 5.7px 吸上，0.021s = 6.3px 不吸
    expect(snapKeyTime(1.019, targets, 300)).toBe(1);
    expect(snapKeyTime(1.021, targets, 300)).toBe(1.021);
  });

  it('dragKeyTarget：位移 → 夹在 [0, dur] → 吸附（往两边拖过头 = 吸到块两端）', () => {
    const clip = keyedClip();
    const card = clip.instances[0]!;
    const step = tickStepFor(90); // 默认 90pps 下步长 1s
    // t=0 拖 +0.03s（2.7px）→ 吸回 0
    expect(dragKeyTarget(clip, card, 0, 0.03, 90, step)).toBe(0);
    // 拖 +0.5s：离 0/1/2 都远 → 不吸，停在 0.5
    expect(dragKeyTarget(clip, card, 0, 0.5, 90, step)).toBe(0.5);
    // 拖 +0.96s：离刻度（局部 1）0.04s = 3.6px → 吸到 1（与 t=1 的帧重合，落盘会被拒）
    expect(dragKeyTarget(clip, card, 0, 0.96, 90, step)).toBe(1);
    // 往右拖过头：夹到 dur=2；往左拖过头：夹到 0
    expect(dragKeyTarget(clip, card, 1, 10, 90, step)).toBe(2);
    expect(dragKeyTarget(clip, card, 1, -10, 90, step)).toBe(0);
  });

  it('dragKeyTo：正常挪帧只改时间不改值，可跨帧；叠在已有帧上被拒，原 clip 不动', () => {
    const clip = keyedClip();
    const moved = dragKeyTo(clip, 'card', 1, 1.5);
    expect(coreKeyTimes(moved.instances[0]!)).toEqual([0, 1.5]);
    expect(moved.instances[0]?.motion?.base?.x?.find((key) => key.t === 1.5)?.v).toBe(200);
    expect(() => dragKeyTo(clip, 'card', 1, 0)).toThrow(/已有帧/);

    // 再加一帧 t=2 变成 0 / 1 / 2 三帧：中间的 1 可以跨过邻帧，正好落在邻帧时刻才拒绝
    const three = writeCorePoseKey(clip, 'card', 2, { base: { x: 300 } });
    expect(() => dragKeyTo(three, 'card', 1, 2)).toThrow(/已有帧/);
    expect(() => dragKeyTo(three, 'card', 1, 0)).toThrow(/已有帧/);
    expect(coreKeyTimes(dragKeyTo(three, 'card', 1, 1.5).instances[0]!)).toEqual([0, 1.5, 2]);
    expect(coreKeyTimes(dragKeyTo(three, 'card', 0, 1.5).instances[0]!)).toEqual([1, 1.5, 2]);
    expect(coreKeyTimes(clip.instances[0]!)).toEqual([0, 1]);
  });
});
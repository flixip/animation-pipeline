// 核心编辑操作：写入/拖动/删除整体关键帧，以及改存在区间时不破坏关键帧。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core';
import type { ClipCore } from '../../contract/schema/clip-core';
import { coreKeyTimes, coreMaxKeyTime } from '../../contract/core-motion';
import { evaluateCoreInstance } from '../../runtime/core-eval';
import {
  CoreEditError,
  moveCorePoseKey,
  patchClipDuration,
  patchClipExit,
  patchCoreCard,
  patchCoreExistence,
  patchCoreFade,
  patchCorePlacement,
  patchCorePose,
  removeCorePoseKey,
  setCoreKeyEase,
  writeCorePoseKey,
} from '../../host/app/core-edit';

const clipOf = (): ClipCore =>
  ClipCoreSchema.parse({
    id: 'intro',
    duration: 6,
    exit: { kind: 'cut' },
    instances: [
      {
        id: 'card',
        proto: 'card',
        existence: { at: 1, dur: 4 },
        placement: { x: 100, y: 200, rot: 0, scale: 1 },
        motion: {
          base: {
            x: [
              { t: 0, v: 100 },
              { t: 2, v: 300 },
            ],
          },
          bones: {
            arm: [
              { t: 0, v: 0 },
              { t: 2, v: 60 },
            ],
          },
        },
      },
    ],
  });

const cardOf = (clip: ClipCore) => clip.instances[0]!;

describe('patchCoreCard · 卡片透明填充与虚线边线', () => {
  const cardClip = (): ClipCore =>
    ClipCoreSchema.parse({
      id: 'cards',
      duration: 4,
      exit: { kind: 'cut' },
      instances: [
        {
          id: 'card',
          proto: '',
          card: { width: 320, height: 180, radius: 16, fill: '#24364c', borderWidth: 3, borderColor: '#5c84a9' },
          existence: { at: 0, dur: 2 },
          placement: { x: 960, y: 540, rot: 0, scale: 1 },
        },
      ],
    });

  it('可改 fillOpacity / borderStyle，保留原填充色与描边，产物能过 schema；旧 fillTransparent 规范化为 fillOpacity', () => {
    const next = patchCoreCard(cardClip(), 'card', { fillOpacity: 0.4, borderStyle: 'dashed' });
    expect(cardOf(next).card).toMatchObject({
      fill: '#24364c',
      fillOpacity: 0.4,
      borderWidth: 3,
      borderColor: '#5c84a9',
      borderStyle: 'dashed',
    });
    expect(cardOf(next).card?.fillTransparent).toBeUndefined();
    expect(ClipCoreSchema.safeParse(next).success).toBe(true);
    const back = patchCoreCard(next, 'card', { fillOpacity: 1, borderStyle: 'solid' });
    expect(cardOf(back).card?.fillOpacity).toBe(1);
    expect(cardOf(back).card?.borderStyle).toBe('solid');
    const legacy = patchCoreCard(cardClip(), 'card', { fillTransparent: true });
    expect(cardOf(legacy).card?.fillOpacity).toBe(0);
    expect(cardOf(legacy).card?.fillTransparent).toBeUndefined();
    const rounded = patchCoreCard(cardClip(), 'card', { fillOpacity: 1 - 33 / 100 });
    expect(cardOf(rounded).card?.fillOpacity).toBe(0.67);
  });

  it('拒绝非法边线类型、越界透明度与对非卡片实例调用', () => {
    expect(() => patchCoreCard(cardClip(), 'card', { borderStyle: 'dotted' as never })).toThrow(CoreEditError);
    expect(() => patchCoreCard(cardClip(), 'card', { fillOpacity: 1.5 })).toThrow(CoreEditError);
    expect(() => patchCoreCard(cardClip(), 'card', { fillOpacity: -0.1 })).toThrow(CoreEditError);
    expect(() => patchCoreCard(cardClip(), 'missing', { fillOpacity: 0 })).toThrow(CoreEditError);
  });
});

describe('patchCorePlacement · 无关键帧时的静态基础姿态', () => {
  const staticClip = (): ClipCore =>
    ClipCoreSchema.parse({
      id: 'intro',
      duration: 5,
      exit: { kind: 'cut' },
      instances: [
        {
          id: 'card',
          proto: 'card',
          existence: { at: 0.5, dur: 2 },
          placement: { x: 960, y: 540, rot: 0, scale: 1 },
        },
      ],
    });

  it('只改 placement，不创建 motion / 关键帧', () => {
    const clip = staticClip();
    const next = patchCorePlacement(clip, 'card', { x: 1000, rot: 15, scale: 1.4 });
    const card = cardOf(next);
    expect(card.placement).toEqual({ x: 1000, y: 540, rot: 15, scale: 1.4 });
    expect(card.motion).toBeUndefined();
    expect(cardOf(clip).placement).toEqual({ x: 960, y: 540, rot: 0, scale: 1 });
  });

  it('保留原有 motion（如果调用方拿的是有键帧的 clip，也不在这里动它）', () => {
    const next = patchCorePlacement(clipOf(), 'card', { y: 300 });
    expect(cardOf(next).placement.y).toBe(300);
    expect(coreKeyTimes(cardOf(next))).toEqual([0, 2]);
  });

  it('拒绝非法值：scale ≤ 0 或非有限数', () => {
    const clip = staticClip();
    expect(() => patchCorePlacement(clip, 'card', { scale: 0 })).toThrow(CoreEditError);
    expect(() => patchCorePlacement(clip, 'card', { x: Number.NaN })).toThrow(CoreEditError);
    expect(() => patchCorePlacement(clip, 'missing', { x: 1 })).toThrow(CoreEditError);
  });
});

describe('patchCorePose · 无关键帧时的静态骨姿态', () => {
  const staticClip = (): ClipCore =>
    ClipCoreSchema.parse({
      id: 'intro',
      duration: 5,
      exit: { kind: 'cut' },
      instances: [
        {
          id: 'card',
          proto: 'card',
          existence: { at: 0.5, dur: 2 },
          placement: { x: 960, y: 540, rot: 0, scale: 1 },
        },
      ],
    });

  it('只改 pose 字段，不创建 motion / 关键帧；值为 0 的骨被清掉', () => {
    const clip = staticClip();
    const withOne = patchCorePose(clip, 'card', { root: 15, child: -8 });
    expect(cardOf(withOne).pose).toEqual({ root: 15, child: -8 });
    expect(cardOf(withOne).motion).toBeUndefined();
    const cleared = patchCorePose(withOne, 'card', { root: 0 });
    expect(cardOf(cleared).pose).toEqual({ child: -8 });
    const empty = patchCorePose(cleared, 'card', { child: 0 });
    expect(cardOf(empty).pose).toBeUndefined();
    // 原 clip 不被改写
    expect(cardOf(clip).pose).toBeUndefined();
  });

  it('拒绝非有限值 / 空骨 id / 不存在的实例', () => {
    const clip = staticClip();
    expect(() => patchCorePose(clip, 'card', { root: Number.NaN })).toThrow(CoreEditError);
    expect(() => patchCorePose(clip, 'card', { '': 10 })).toThrow(CoreEditError);
    expect(() => patchCorePose(clip, 'missing', { root: 10 })).toThrow(CoreEditError);
  });
});

describe('writeCorePoseKey · 写姿态关键帧', () => {
  it('新建关键帧：基础四路 + 给出骨全部落在同一局部时刻', () => {
    const next = writeCorePoseKey(clipOf(), 'card', 1, {
      base: { x: 200, y: 220, rot: 30, scale: 1.2 },
      bones: { arm: 15 },
    });
    const card = cardOf(next);
    expect(coreKeyTimes(card)).toEqual([0, 1, 2]);
    expect(card.motion?.base?.y).toEqual([{ t: 1, v: 220 }]);
    expect(card.motion?.bones?.arm?.find((key) => key.t === 1)?.v).toBe(15);
    // 不传的通道不被碰：已有臂/腿轨道保持原样
    expect(card.motion?.base?.x).toHaveLength(3);
    // 原 clip 不被改写
    expect(coreKeyTimes(cardOf(clipOf()))).toEqual([0, 2]);
  });

  it('同一时刻已有帧时只更新值，保留原 ease；传了 ease 才替换', () => {
    const withEase = writeCorePoseKey(clipOf(), 'card', 2, { base: { x: 350 } }, 'inOut');
    expect(cardOf(withEase).motion?.base?.x?.find((key) => key.t === 2)).toEqual({
      t: 2,
      v: 350,
      ease: 'inOut',
    });
    const keep = writeCorePoseKey(withEase, 'card', 2, { base: { x: 380 } });
    expect(cardOf(keep).motion?.base?.x?.find((key) => key.t === 2)).toEqual({
      t: 2,
      v: 380,
      ease: 'inOut',
    });
  });

  it('写局部 t=1 后再求值：中间过渡立刻生效', () => {
    const next = writeCorePoseKey(clipOf(), 'card', 1, { base: { x: 200 } });
    // 局部 t=0.5（clip t=1.5）：原 0→1 为 100→200，中点 150
    expect(evaluateCoreInstance(cardOf(next), 1.5)?.base.x).toBe(150);
  });

  it('拒绝越出存在区间的时间、空快照、非法 scale', () => {
    const clip = clipOf();
    expect(() => writeCorePoseKey(clip, 'card', 4.1, { base: { x: 1 } })).toThrow(CoreEditError);
    expect(() => writeCorePoseKey(clip, 'card', 1, {})).toThrow(CoreEditError);
    expect(() => writeCorePoseKey(clip, 'card', 1, { base: { scale: 0 } })).toThrow(CoreEditError);
    expect(() => writeCorePoseKey(clip, 'nope', 1, { base: { x: 1 } })).toThrow(CoreEditError);
  });
});

describe('moveCorePoseKey · 拖关键帧', () => {
  it('拖动中间帧：只改时间不改值，同时影响左右两段', () => {
    const next = moveCorePoseKey(clipOf(), 'card', 2, 3);
    const card = cardOf(next);
    expect(coreKeyTimes(card)).toEqual([0, 3]);
    expect(card.motion?.base?.x?.find((key) => key.t === 3)?.v).toBe(300);
    expect(card.motion?.bones?.arm?.find((key) => key.t === 3)?.v).toBe(60);
    // 原 clip 不被暗改
    expect(coreKeyTimes(cardOf(clipOf()))).toEqual([0, 2]);
  });

  it('可以跨过相邻关键帧；落在已有帧同一时刻或越出存在区间仍拒绝', () => {
    const clip = writeCorePoseKey(clipOf(), 'card', 1, { base: { x: 150 } });
    const crossed = moveCorePoseKey(clip, 'card', 1, 1.5);
    expect(coreKeyTimes(cardOf(crossed))).toEqual([0, 1.5, 2]);
    expect(cardOf(crossed).motion?.base?.x?.find((key) => key.t === 1.5)?.v).toBe(150);
    expect(cardOf(crossed).motion?.base?.x?.find((key) => key.t === 2)?.v).toBe(300);
    expect(() => moveCorePoseKey(clip, 'card', 1, 2)).toThrow(/已有帧/);
    expect(() => moveCorePoseKey(clip, 'card', 1, 0)).toThrow(/已有帧/);
    expect(() => moveCorePoseKey(clip, 'card', 1, 4.5)).toThrow(CoreEditError);
    expect(() => moveCorePoseKey(clip, 'card', 0.5, 0.8)).toThrow(/没有关键帧/);
  });
});

describe('removeCorePoseKey · 删关键帧', () => {
  it('删掉整帧后清空残留空轨道/空对象', () => {
    const one = writeCorePoseKey(clipOf(), 'card', 1, { base: { x: 150 }, bones: { leg: 20 } });
    const two = removeCorePoseKey(one, 'card', 1);
    const card = cardOf(two);
    expect(coreKeyTimes(card)).toEqual([0, 2]);
    expect(card.motion?.bones?.leg).toBeUndefined();
    // 只剩空轨道的实例删完后 motion 整个消失
    const only = writeCorePoseKey(
      ClipCoreSchema.parse({
        id: 'c',
        duration: 2,
        exit: { kind: 'cut' },
        instances: [
          { id: 'x', proto: 'p', existence: { at: 0, dur: 2 }, placement: { x: 0, y: 0, rot: 0, scale: 1 } },
        ],
      }),
      'x',
      1,
      { base: { x: 5 } },
    );
    expect(cardOf(removeCorePoseKey(only, 'x', 1)).motion).toBeUndefined();
  });

  it('没有该时刻的关键帧时报错，不静默成功', () => {
    expect(() => removeCorePoseKey(clipOf(), 'card', 1.5)).toThrow(/没有关键帧/);
  });
});

describe('patchCoreExistence · 存在区间与关键帧', () => {
  it('整体挪存在块：关键帧局部时间不变，clip 时刻整体平移', () => {
    const moved = patchCoreExistence(clipOf(), 'card', { at: 2 });
    const card = cardOf(moved);
    expect(coreKeyTimes(card)).toEqual([0, 2]);
    expect(evaluateCoreInstance(card, 2.5)?.base.x).toBe(150);
    expect(coreMaxKeyTime(card)).toBe(2);
  });

  it('缩短存在时长不能把关键帧挤出区间', () => {
    expect(() => patchCoreExistence(clipOf(), 'card', { dur: 1.5 })).toThrow(/挤出存在区间/);
    // 先删掉 t=2 的帧再缩就合法
  });

  it('延长存在时长合法；存在起点/时长越界报错；渐入不能长过新寿命', () => {
    const extended = patchCoreExistence(clipOf(), 'card', { dur: 5 });
    expect(cardOf(extended).existence.dur).toBe(5);
    expect(() => patchCoreExistence(clipOf(), 'card', { at: 3, dur: 4 })).toThrow(/超出片段时长/);
    expect(() => patchCoreExistence(clipOf(), 'card', { dur: 0 })).toThrow(CoreEditError);
    const withFade = ClipCoreSchema.parse({
      ...clipOf(),
      instances: [
        {
          ...cardOf(clipOf()),
          existence: { at: 1, dur: 4, enter: { dur: 1.5 } },
        },
      ],
    });
    expect(() => patchCoreExistence(withFade, 'card', { dur: 1 })).toThrow(/挤出存在区间|渐入/);
  });
});

describe('patchCoreFade · 渐入 / 渐出', () => {
  it('给两端各设一段：只写 existence，关键帧与出生布局一个数都不动', () => {
    const clip = clipOf();
    const enter = patchCoreFade(clip, 'card', 'enter', 0.8);
    expect(cardOf(enter).existence.enter).toEqual({ dur: 0.8 });
    expect(coreKeyTimes(cardOf(enter))).toEqual([0, 2]);
    expect(cardOf(enter).placement).toEqual(cardOf(clip).placement);

    const both = patchCoreFade(enter, 'card', 'exit', 1.2, [1, 0]);
    expect(cardOf(both).existence.exit).toEqual({ dur: 1.2, opacity: [1, 0] });
    expect(ClipCoreSchema.safeParse(both).success).toBe(true);
  });

  it('同时改渐入的时长与透明度：半透明淡入不是"只能 0→1"', () => {
    const half = patchCoreFade(clipOf(), 'card', 'enter', 1, [0.2, 0.9]);
    expect(cardOf(half).existence.enter).toEqual({ dur: 1, opacity: [0.2, 0.9] });
    // 不重给透明度时保留原来的那对
    const longer = patchCoreFade(half, 'card', 'enter', 1.5);
    expect(cardOf(longer).existence.enter).toEqual({ dur: 1.5, opacity: [0.2, 0.9] });
  });

  it('null 去掉这一端；超过存在时长 / 非正数都拒', () => {
    const withExit = patchCoreFade(clipOf(), 'card', 'exit', 1);
    expect(patchCoreFade(withExit, 'card', 'exit', null).instances[0]?.existence.exit).toBeUndefined();
    expect(() => patchCoreFade(clipOf(), 'card', 'enter', 0)).toThrow(/必须大于 0/);
    expect(() => patchCoreFade(clipOf(), 'card', 'enter', 5)).toThrow(/超过了存在时长/);
  });

  it('渐入 + 渐出不能超过存在时长：两段重叠会被拒，刚好接上合法', () => {
    // card 存在 4s：先渐入 1.5s，再渐出 3s → 4.5 > 4，重叠
    const enter = patchCoreFade(clipOf(), 'card', 'enter', 1.5);
    expect(() => patchCoreFade(enter, 'card', 'exit', 3)).toThrow(/重叠/);
    expect(patchCoreFade(enter, 'card', 'exit', 2.5).instances[0]?.existence.exit?.dur).toBe(2.5);
    // 缩短存在时长把两段挤重叠也拒（1 + 1 = 2 > 1.5）
    const both = patchCoreFade(patchCoreFade(clipOf(), 'card', 'enter', 1), 'card', 'exit', 1);
    expect(() => patchCoreExistence(both, 'card', { dur: 1.5 })).toThrow(/重叠/);
  });
});

describe('patchCoreExistence · 最短时长', () => {
  it('存在时长有下界 MIN_DUR：比 0.1s 还短就拒（时间轴上点不中）；刚好 0.1s 可以', () => {
    const bare = ClipCoreSchema.parse({
      id: 'intro',
      duration: 6,
      exit: { kind: 'cut' },
      instances: [{ id: 'x', proto: 'p', existence: { at: 1, dur: 4 }, placement: { x: 0, y: 0, rot: 0, scale: 1 } }],
    });
    expect(() => patchCoreExistence(bare, 'x', { dur: 0.05 })).toThrow(/太短/);
    expect(patchCoreExistence(bare, 'x', { dur: 0.1 }).instances[0]?.existence.dur).toBe(0.1);
  });
});

describe('patchClipDuration · 片段时长', () => {
  it('变长随便改；缩短到仍包住全部实例（card 活到 5s）也合法，实例原样不动', () => {
    const clip = clipOf(); // duration 6，card at=1 dur=4 → 活到 5s
    expect(patchClipDuration(clip, 8).duration).toBe(8);
    const shorter = patchClipDuration(clip, 5);
    expect(shorter.duration).toBe(5);
    expect(shorter.instances).toEqual(clip.instances);
    expect(ClipCoreSchema.safeParse(shorter).success).toBe(true);
  });

  it('缩短到把实例截断 / 出口渐出越界 / 非正数：都拒并说清原因', () => {
    const clip = clipOf();
    expect(() => patchClipDuration(clip, 4.5)).toThrow(/越界/);
    expect(() => patchClipDuration(clip, 0)).toThrow(/大于 0/);
    expect(() => patchClipDuration(clip, Number.NaN)).toThrow(CoreEditError);
    const emptyFade = ClipCoreSchema.parse({
      id: 'c',
      duration: 6,
      exit: { kind: 'fade', dur: 3 },
      instances: [],
    });
    expect(() => patchClipDuration(emptyFade, 2)).toThrow(/出口渐出/);
    expect(patchClipDuration(emptyFade, 3).duration).toBe(3);
  });
});

describe('patchClipExit · 片段出口', () => {
  it('切 ↔ 渐出 互转；只改 exit，实例不动', () => {
    const clip = clipOf();
    const fade = patchClipExit(clip, { kind: 'fade', dur: 1.2 });
    expect(fade.exit).toEqual({ kind: 'fade', dur: 1.2 });
    expect(fade.instances).toEqual(clip.instances);
    expect(patchClipExit(fade, { kind: 'cut' }).exit).toEqual({ kind: 'cut' });
  });

  it('渐出时长必须 > 0 且不超过片段时长（相等可以，等于整段淡出）', () => {
    const clip = clipOf(); // duration 6
    expect(() => patchClipExit(clip, { kind: 'fade', dur: 0 })).toThrow(/大于 0/);
    expect(() => patchClipExit(clip, { kind: 'fade', dur: 6.5 })).toThrow(/超过了片段时长/);
    expect(patchClipExit(clip, { kind: 'fade', dur: 6 }).exit).toEqual({ kind: 'fade', dur: 6 });
  });
});

describe('setCoreKeyEase · 关键帧的 ease（到下一帧的过渡）', () => {
  it('同一时刻所有通道的关键帧一起改，过渡立刻照新 ease 走', () => {
    const clip = clipOf(); // card：x 与 arm 都有 t=0 / t=2 两帧，100→300
    const withEase = setCoreKeyEase(clip, 'card', 0, 'inOut');
    const card = cardOf(withEase);
    expect(card.motion?.base?.x?.find((key) => key.t === 0)?.ease).toBe('inOut');
    expect(card.motion?.bones?.arm?.find((key) => key.t === 0)?.ease).toBe('inOut');
    // 局部 0.5（clip 1.5）= 0→2 的四分之一：smoothstep(0.25)=0.15625 → 100 + 200×0.15625 = 131.25
    expect(evaluateCoreInstance(card, 1.5)?.base.x).toBeCloseTo(131.25, 6);
    expect(ClipCoreSchema.safeParse(withEase).success).toBe(true);
    // 原 clip 不被改
    expect(cardOf(clipOf()).motion?.base?.x?.[0]?.ease).toBeUndefined();
  });

  it('hold 定格：到下一帧之前一直保持起点值；改回 linear 就把 ease 字段删掉', () => {
    const held = setCoreKeyEase(clipOf(), 'card', 0, 'hold');
    expect(evaluateCoreInstance(cardOf(held), 2.9)?.base.x).toBe(100);
    expect(evaluateCoreInstance(cardOf(held), 3)?.base.x).toBe(300);
    const linear = setCoreKeyEase(held, 'card', 0, 'linear');
    expect(cardOf(linear).motion?.base?.x?.[0]).toEqual({ t: 0, v: 100 });
    expect(cardOf(linear).motion?.bones?.arm?.[0]).toEqual({ t: 0, v: 0 });
    expect(ClipCoreSchema.safeParse(linear).success).toBe(true);
  });

  it('只碰该时刻的帧：另一刻的值与 ease 原样不动', () => {
    const withEase = setCoreKeyEase(clipOf(), 'card', 2, 'inOut');
    expect(cardOf(withEase).motion?.base?.x?.[1]).toEqual({ t: 2, v: 300, ease: 'inOut' });
    expect(cardOf(withEase).motion?.base?.x?.[0]).toEqual({ t: 0, v: 100 });
  });

  it('该时刻没有关键帧 / 实例没有 motion / 实例不存在：都拒', () => {
    expect(() => setCoreKeyEase(clipOf(), 'card', 1.5, 'inOut')).toThrow(/没有关键帧/);
    const bare = ClipCoreSchema.parse({
      id: 'c',
      duration: 2,
      exit: { kind: 'cut' },
      instances: [{ id: 'x', proto: 'p', existence: { at: 0, dur: 2 }, placement: { x: 0, y: 0, rot: 0, scale: 1 } }],
    });
    expect(() => setCoreKeyEase(bare, 'x', 1, 'hold')).toThrow(/没有关键帧/);
    expect(() => setCoreKeyEase(clipOf(), 'nope', 0, 'hold')).toThrow(CoreEditError);
  });
});
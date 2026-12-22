// 剪辑核心模型 schema：只钉最小范围（实例 / 存在 / 关键帧轨道）的合法边界。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core';

const instance = (over: Record<string, unknown> = {}) => ({
  id: 'card',
  proto: 'card',
  existence: { at: 0.5, dur: 2 },
  placement: { x: 10, y: 20, rot: 0, scale: 1 },
  ...over,
});

const clip = (over: Record<string, unknown> = {}) => ({
  id: 'intro',
  duration: 4,
  exit: { kind: 'cut' },
  instances: [instance()],
  ...over,
});

describe('ClipCoreSchema · 最小核心形状', () => {
  it('合法：无关键帧的静态实例可以通过', () => {
    const parsed = ClipCoreSchema.parse(clip());
    expect(parsed.instances[0]?.placement).toEqual({ x: 10, y: 20, rot: 0, scale: 1 });
    expect(parsed.instances[0]?.motion).toBeUndefined();
  });

  it('合法：无关键帧的实例可以带静态骨姿态 pose；拒绝非法骨 id / 非有限角度', () => {
    const parsed = ClipCoreSchema.parse(clip({ instances: [instance({ pose: { arm: 30, leg: -12 } })] }));
    expect(parsed.instances[0]?.pose).toEqual({ arm: 30, leg: -12 });
    expect(ClipCoreSchema.safeParse(clip({ instances: [instance({ pose: { '': 10 } })] })).success).toBe(false);
    expect(ClipCoreSchema.safeParse(clip({ instances: [instance({ pose: { arm: Number.POSITIVE_INFINITY } })] })).success).toBe(false);
  });

  it('合法：基础四路 + 骨轨道，关键帧用存在区间内的局部时间', () => {
    const parsed = ClipCoreSchema.parse(
      clip({
        instances: [
          instance({
            motion: {
              base: {
                x: [
                  { t: 0, v: 10 },
                  { t: 2, v: 110, ease: 'inOut' },
                ],
                y: [{ t: 0, v: 20 }],
                rot: [{ t: 1, v: 90, ease: 'hold' }],
                scale: [{ t: 0, v: 1 }, { t: 2, v: 2 }],
              },
              bones: { arm: [{ t: 0, v: 0 }, { t: 1.5, v: 45 }] },
            },
          }),
        ],
      }),
    );
    expect(parsed.instances[0]?.motion?.bones?.arm).toHaveLength(2);
  });

  it('拒绝未知字段：核心模型不留万能字段', () => {
    expect(ClipCoreSchema.safeParse(clip({ subtitle: 'x' })).success).toBe(false);
    expect(ClipCoreSchema.safeParse(clip({ instances: [instance({ actions: [] })] })).success).toBe(false);
  });

  it('固有卡片：fillOpacity 连续不透明度与虚线边线可选；旧 fillTransparent 仍兼容；非法值拒绝', () => {
    const card = (extra: Record<string, unknown> = {}) => ({
      width: 300,
      height: 180,
      radius: 12,
      fill: '#24364c',
      borderWidth: 3,
      borderColor: '#5c84a9',
      ...extra,
    });
    const intrinsic = (cardData: Record<string, unknown>) =>
      clip({
        instances: [{ id: 'card', proto: '', card: cardData, existence: { at: 0, dur: 2 }, placement: { x: 10, y: 20, rot: 0, scale: 1 } }],
      });
    const old = ClipCoreSchema.parse(intrinsic(card()));
    expect(old.instances[0]?.card?.fillOpacity).toBeUndefined();
    expect(old.instances[0]?.card?.fillTransparent).toBeUndefined();
    expect(old.instances[0]?.card?.borderStyle).toBeUndefined();
    const half = ClipCoreSchema.parse(intrinsic(card({ fillOpacity: 0.4, borderStyle: 'dashed' })));
    expect(half.instances[0]?.card?.fillOpacity).toBe(0.4);
    expect(half.instances[0]?.card?.borderStyle).toBe('dashed');
    const legacy = ClipCoreSchema.parse(intrinsic(card({ fillTransparent: true })));
    expect(legacy.instances[0]?.card?.fillTransparent).toBe(true);
    expect(ClipCoreSchema.safeParse(intrinsic(card({ fillOpacity: 0 }))).success).toBe(true);
    expect(ClipCoreSchema.safeParse(intrinsic(card({ fillOpacity: 1 }))).success).toBe(true);
    expect(ClipCoreSchema.safeParse(intrinsic(card({ fillOpacity: -0.1 }))).success).toBe(false);
    expect(ClipCoreSchema.safeParse(intrinsic(card({ fillOpacity: 1.1 }))).success).toBe(false);
    expect(ClipCoreSchema.safeParse(intrinsic(card({ fillOpacity: 'half' }))).success).toBe(false);
    expect(ClipCoreSchema.safeParse(intrinsic(card({ borderStyle: 'dotted' }))).success).toBe(false);
    expect(ClipCoreSchema.safeParse(intrinsic(card({ fillTransparent: 'yes' }))).success).toBe(false);
  });

  it('合法：动作块落在存在区间内；无 base 或旧 base 都接受；越界 / 重复 id / 同属性重叠拒绝', () => {
    const block = {
      id: 'act-1',
      actionId: 'turn',
      label: '翻转 90°',
      at: 0.5,
      dur: 1,
      lockDur: false,
      writes: ['yaw'],
    };
    const parsed = ClipCoreSchema.parse(clip({ instances: [instance({ actionBlocks: [block] })] }));
    expect(parsed.instances[0]?.actionBlocks?.[0]).toEqual(block);
    const legacy = ClipCoreSchema.parse(
      clip({ instances: [instance({ actionBlocks: [{ ...block, base: { yaw: 0, pitch: 26 } }] })] }),
    );
    expect(legacy.instances[0]?.actionBlocks?.[0]?.base).toEqual({ yaw: 0, pitch: 26 });
    const withBlocks = (actionBlocks: unknown) =>
      ClipCoreSchema.safeParse(clip({ instances: [instance({ actionBlocks })] })).success;
    expect(withBlocks([{ ...block, dur: 1.6 }])).toBe(false);
    expect(withBlocks([block, { ...block, label: '重复 id' }])).toBe(false);
    expect(withBlocks([{ ...block, writes: [] }])).toBe(false);
    expect(withBlocks([{ ...block, writes: ['yaw', 'yaw'] }])).toBe(false);
    expect(withBlocks([{ ...block, id: '' }])).toBe(false);
    expect(withBlocks([{ ...block, extra: true }])).toBe(false);
    const second = { ...block, id: 'act-2', actionId: 'turn-2', label: '第二段', at: 1.2, dur: 0.8 };
    expect(withBlocks([block, second])).toBe(false);
    expect(withBlocks([block, { ...second, writes: ['pitch'] }])).toBe(true);
    expect(withBlocks([block, { ...second, at: 1.5, dur: 0.5 }])).toBe(true);
  });

  it('拒绝关键帧越出存在时长', () => {
    const result = ClipCoreSchema.safeParse(
      clip({ instances: [instance({ motion: { base: { x: [{ t: 2.1, v: 0 }] } } })] }),
    );
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toContain('超出存在时长');
  });

  it('拒绝同一轨道关键帧时间乱序或重复', () => {
    const bad = clip({
      instances: [
        instance({
          motion: {
            base: {
              x: [
                { t: 1, v: 0 },
                { t: 1, v: 1 },
              ],
            },
          },
        }),
      ],
    });
    expect(ClipCoreSchema.safeParse(bad).success).toBe(false);
    const unsorted = clip({
      instances: [instance({ motion: { base: { x: [{ t: 1, v: 0 }, { t: 0.5, v: 1 }] } } })],
    });
    expect(ClipCoreSchema.safeParse(unsorted).success).toBe(false);
  });

  it('拒绝空轨道与非法 scale', () => {
    expect(ClipCoreSchema.safeParse(clip({ instances: [instance({ motion: { base: { x: [] } } })] })).success).toBe(false);
    const badScale = clip({
      instances: [
        instance({
          motion: {
            base: {
              scale: [{ t: 0, v: 0 }],
            },
          },
        }),
      ],
    });
    expect(ClipCoreSchema.safeParse(badScale).success).toBe(false);
  });

  it('拒绝重复实例 id、存在越出片段、渐入长过存在', () => {
    expect(ClipCoreSchema.safeParse(clip({ instances: [instance(), instance()] })).success).toBe(false);
    expect(
      ClipCoreSchema.safeParse(clip({ instances: [instance({ existence: { at: 3, dur: 2 } })] })).success,
    ).toBe(false);
    expect(
      ClipCoreSchema.safeParse(
        clip({ instances: [instance({ existence: { at: 0, dur: 1, enter: { dur: 1.5 } } })] }),
      ).success,
    ).toBe(false);
  });

  it('拒绝非法渐入透明度与负时间', () => {
    expect(
      ClipCoreSchema.safeParse(
        clip({ instances: [instance({ existence: { at: 0, dur: 1, enter: { dur: 0.5, opacity: [0, 2] } } })] }),
      ).success,
    ).toBe(false);
    expect(
      ClipCoreSchema.safeParse(clip({ instances: [instance({ motion: { bones: { arm: [{ t: -0.1, v: 0 }] } } })] }))
        .success,
    ).toBe(false);
  });

  it('拒绝渐入与渐出重叠：两段加起来超过存在时长；刚好接上合法', () => {
    const overlap = clip({
      instances: [instance({ existence: { at: 0, dur: 2, enter: { dur: 1.5 }, exit: { dur: 1 } } })],
    });
    const result = ClipCoreSchema.safeParse(overlap);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toContain('重叠');
    expect(
      ClipCoreSchema.safeParse(
        clip({ instances: [instance({ existence: { at: 0, dur: 2, enter: { dur: 1 }, exit: { dur: 1 } } })] }),
      ).success,
    ).toBe(true);
  });

  it('合法：片段背景色覆盖可选；空串拒绝', () => {
    expect(ClipCoreSchema.parse(clip({ background: '#f4efe2' })).background).toBe('#f4efe2');
    expect(ClipCoreSchema.safeParse(clip({ background: '' })).success).toBe(false);
    expect(ClipCoreSchema.safeParse(clip({ background: 123 })).success).toBe(false);
  });

  it('入口转场 transitionIn：合法 kind + dur ≤ 片段时长；越界 / 未知 kind / 负时长拒绝', () => {
    const ok = ClipCoreSchema.parse(clip({ transitionIn: { kind: 'crossfade', dur: 1.2 } }));
    expect(ok.transitionIn).toEqual({ kind: 'crossfade', dur: 1.2 });
    expect(ClipCoreSchema.safeParse(clip({ transitionIn: { kind: 'dip', dur: 4 } })).success).toBe(true);
    expect(ClipCoreSchema.safeParse(clip({ transitionIn: { kind: 'morph', dur: 1.5 } })).success).toBe(true);
    expect(ClipCoreSchema.safeParse(clip({ transitionIn: { kind: 'reveal', dur: 1.5 } })).success).toBe(true);
    expect(ClipCoreSchema.safeParse(clip({ transitionIn: { kind: 'dip', dur: 4.1 } })).success).toBe(false);
    expect(ClipCoreSchema.safeParse(clip({ transitionIn: { kind: 'wipe', dur: 1 } })).success).toBe(false);
    expect(ClipCoreSchema.safeParse(clip({ transitionIn: { kind: 'dip', dur: 0 } })).success).toBe(false);
    expect(ClipCoreSchema.safeParse(clip({ transitionIn: { kind: 'dip', dur: 1, extra: true } })).success).toBe(false);
  });
});
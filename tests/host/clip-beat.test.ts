// 时间轴节拍吸附（存在块 / 关键帧）与「选中关键帧 / 镜头帧一键对齐最近拍点」纯函数。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core.ts';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import { coreKeyTimes } from '../../contract/core-motion.ts';
import { CoreEditError } from '../../host/app/core-edit.ts';
import { dragExistenceLeft, dragExistenceMove, dragExistenceRight, dragKeyTarget } from '../../host/clip/clip-drag.ts';
import { alignCameraKeyToBeat, alignPoseKeyToBeat } from '../../host/clip/clip-beat.ts';
import { tickStepFor } from '../../host/clip/clip-scale.ts';

const cardClip = (): ClipCore =>
  ClipCoreSchema.parse({
    id: 'intro',
    duration: 5,
    exit: { kind: 'cut' },
    camera: {
      cx: 0,
      cy: 0,
      zoom: 1,
      keys: [
        { t: 0.5, cx: 0, cy: 0, zoom: 1 },
        { t: 2.4, cx: 50, cy: 0, zoom: 1.2 },
      ],
    },
    instances: [
      {
        id: 'card',
        proto: 'card',
        existence: { at: 1, dur: 3 },
        placement: { x: 100, y: 200, rot: 0, scale: 1 },
        motion: { base: { x: [{ t: 0, v: 100 }, { t: 1, v: 200 }] } },
      },
    ],
  });

describe('clip-drag · 节拍吸附', () => {
  const snap = (beats: number[], pps = 100) => ({ beats, pps });

  it('dragExistenceMove：左缘 / 右缘取更近的拍点吸附，落盘保留 4 位小数', () => {
    const clip = cardClip(); // at=1 dur=3 (end=4)
    const card = cardClip().instances[0]!;
    // 左缘 raw 1.02 距拍点 1.04 有 0.02；右缘 raw 4.02 距拍点 4.03 有 0.01 → 右缘更近，整块移到 at=1.03
    const moved = dragExistenceMove(clip, card, 0.02, snap([1.04, 4.03]));
    expect(moved.instances[0]?.existence.at).toBe(1.03);
    expect(moved.instances[0]?.existence.dur).toBe(3);
    expect(ClipCoreSchema.safeParse(moved).success).toBe(true);
  });

  it('dragExistenceMove：超出 6px 容差不吸附，维持原行为', () => {
    const clip = cardClip();
    const card = clip.instances[0]!;
    // 90pps 下 0.08s = 7.2px > 6px
    const moved = dragExistenceMove(clip, card, 0.08, snap([1.08], 90));
    expect(moved.instances[0]?.existence.at).toBe(1.08);
  });

  it('dragExistenceLeft：左缘吸附拍点，右端钉住、时长随动', () => {
    const clip = cardClip(); // 右端 4
    const next = dragExistenceLeft(clip, clip.instances[0]!, 0.02, snap([1.04]));
    expect(next.instances[0]?.existence).toEqual({ at: 1.04, dur: 2.96 });
  });

  it('dragExistenceRight：右缘吸附拍点，超片尾仍自动延长 clip.duration', () => {
    const clip = cardClip(); // at=1 dur=3 end=4 duration=5
    const inner = dragExistenceRight(clip, clip.instances[0]!, 0.02, snap([4.03]));
    expect(inner.instances[0]?.existence).toEqual({ at: 1, dur: 3.03 });

    const long = dragExistenceRight(clip, clip.instances[0]!, 2.02, snap([6.03]));
    expect(long.instances[0]?.existence).toEqual({ at: 1, dur: 5.03 });
    expect(long.duration).toBe(6.03);
  });

  it('dragKeyTarget：clip 内拍点换算成实例局部秒后参与 6px 吸附（拍点 4 位不被 roundT 抹平）', () => {
    const clip = cardClip(); // at=1 dur=3；clip 拍点 2.03 → 实例局部 1.03
    const card = clip.instances[0]!;
    const step = tickStepFor(100); // 100pps 默认步长 1s → 标尺目标局部 1
    // keyFrom=0，拖到局部 1.02：离标尺局部 1 有 0.02（2px），离拍点 1.03 有 0.01（1px）→ 吸拍点 1.03
    expect(dragKeyTarget(clip, card, 0, 1.02, 100, step, 6, [2.03])).toBe(1.03);
    // 拖到 1.09：离拍点 0.06 = 6px 边界内 → 仍吸 1.03
    expect(dragKeyTarget(clip, card, 0, 1.09, 100, step, 6, [2.03])).toBe(1.03);
    // 超容差 → 不吸
    expect(dragKeyTarget(clip, card, 0, 1.2, 100, step, 6, [2.03])).toBe(1.2);
  });
});

describe('clip-beat · 选中事件一键对齐最近拍点', () => {
  it('姿态关键帧：对齐到实例存在区间内最近拍点（clip 绝对秒 → 局部秒）', () => {
    const clip = cardClip(); // card at=1 dur=3，关键帧局部 t=1 → 绝对 2
    const result = alignPoseKeyToBeat(clip, 'card', 1, [1.25, 2.02, 3.5]);
    expect(result.beat).toBe(2.02);
    expect(result.keyT).toBe(1.02);
    expect(coreKeyTimes(result.clip.instances[0]!)).toEqual([0, 1.02]);
  });

  it('姿态关键帧：已对齐时原样返回；实例区间内无拍点 / 吸到已有帧上时拒绝', () => {
    const clip = cardClip();
    const already = alignPoseKeyToBeat(clip, 'card', 1, [1.25, 2]);
    expect(already.clip).toBe(clip);
    expect(already.deltaBefore).toBe(0);
    expect(() => alignPoseKeyToBeat(clip, 'card', 1, [4.5])).toThrow(CoreEditError);
    // 有局部 t=0 的关键帧，把 t=1 吸到绝对 1.0（局部 0）会叠到前帧上
    expect(() => alignPoseKeyToBeat(clip, 'card', 1, [1.0])).toThrow(/已有帧/);
  });

  it('镜头帧：对齐到最近拍点；已对齐原样返回；片段内无拍点拒绝', () => {
    const clip = cardClip(); // 镜头帧 0.5 / 2.4
    const moved = alignCameraKeyToBeat(clip, 0.5, [0.9, 1.5]);
    expect(moved.keyT).toBe(0.9);
    expect(moved.beat).toBe(0.9);
    expect(moved.clip.camera?.keys?.map((key) => key.t)).toEqual([0.9, 2.4]);

    const second = alignCameraKeyToBeat(moved.clip, 2.4, [0.9, 2.7]);
    expect(second.keyT).toBe(2.7);
    expect(second.clip.camera?.keys?.map((key) => key.t)).toEqual([0.9, 2.7]);
    expect(alignCameraKeyToBeat(second.clip, 2.7, [2.7]).clip).toBe(second.clip);
    expect(() => alignCameraKeyToBeat(clip, 0.5, [])).toThrow(CoreEditError);
  });
});
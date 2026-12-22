// 时间轴轨道纯函数：最下方始终预留一条空轨，拖进去可新建一条最下层轨道；再往后的行号仍拒绝。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core';
import { assignLane, laneDropConflict, resolveLanes } from '../../host/clip/clip-lanes';

const clipOf = () =>
  ClipCoreSchema.parse({
    id: 'intro',
    duration: 8,
    exit: { kind: 'cut' },
    instances: [
      { id: 'text', proto: 'text', existence: { at: 0, dur: 2, lane: 0 }, placement: { x: 0, y: 0, rot: 0, scale: 1 } },
      { id: 'card', proto: 'card', existence: { at: 0, dur: 2, lane: 1 }, placement: { x: 0, y: 0, rot: 0, scale: 1 } },
      { id: 'arm', proto: 'arm', existence: { at: 4, dur: 2, lane: 1 }, placement: { x: 0, y: 0, rot: 0, scale: 1 } },
    ],
  });

describe('assignLane · 拖进最下方预留空轨', () => {
  it('目标行号 = 当前轨道数时在底部新建一条轨道，原同轨块留在原行', () => {
    const clip = clipOf();
    const next = assignLane(clip, 'card', 2);
    const layout = resolveLanes(next);
    expect(layout.rows.map((row) => row.instances.map((item) => item.id))).toEqual([
      ['text'],
      ['arm'],
      ['card'],
    ]);
    expect(next.instances.find((item) => item.id === 'card')?.existence.lane).toBe(2);
  });

  it('空轨没有时间冲突；再往下的行号（超过预留空轨 1 行）仍拒绝', () => {
    const clip = clipOf();
    expect(laneDropConflict(clip, 'card', 2)).toBeNull();
    expect(() => assignLane(clip, 'card', 3)).toThrow(/目标轨道不存在/);
  });

  it('把别的行拖进空轨时仍按本来规则拒绝重叠冲突的已有轨', () => {
    const clip = clipOf();
    expect(laneDropConflict(clip, 'card', 0)?.id).toBe('text');
    expect(() => assignLane(clip, 'card', 0)).toThrow(/目标轨道/);
  });
});
// 锁帧模型：Ctrl 选两帧锁住后间隔固定，拖动整组平移；动作起止帧锁帧 = 整段平移、时长不变。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core';
import type { ClipCore, ClipInstance } from '../../contract/schema/clip-core';
import type { ActionWrap } from '../../contract/types';
import { coreKeyTimes } from '../../contract/core-motion';
import {
  frameLockCluster,
  isFramePairLocked,
  movedFrameSelection,
  toggleFrameLock,
} from '../../host/app/core-frame-locks';
import { moveCorePoseKey, removeCorePoseKey } from '../../host/app/core-edit';
import { bakeCoreAction } from '../../host/app/core-prop-edit';

const clipOf = (): ClipCore =>
  ClipCoreSchema.parse({
    id: 'intro',
    duration: 6,
    exit: { kind: 'cut' },
    instances: [
      {
        id: 'cube',
        proto: 'cube-pilot',
        props: { yaw: 0, pitch: 26 },
        existence: { at: 0, dur: 5 },
        placement: { x: 10, y: 20, rot: 0, scale: 1 },
        motion: {
          base: {
            x: [
              { t: 0, v: 10 },
              { t: 2, v: 30 },
            ],
          },
        },
        propTracks: {
          yaw: [
            { t: 1, v: 0 },
            { t: 1.5, v: 45 },
            { t: 2, v: 90 },
          ],
          pitch: [{ t: 3, v: 40 }],
        },
        actionBlocks: [
          { id: 'act-1', actionId: 'turn', label: '翻转', at: 1, dur: 1, writes: ['yaw'] },
        ],
      },
    ],
  });

const instOf = (clip: ClipCore): ClipInstance => clip.instances[0]!;

describe('锁帧 · 数据与连通组', () => {
  it('toggleFrameLock 加锁 / 解锁不改帧集合，schema 校验锁端点在存在区间内', () => {
    const base = clipOf();
    const locked = toggleFrameLock(instOf(base), 1, 2);
    expect(locked.frameLocks).toEqual([{ a: 1, b: 2 }]);
    expect(isFramePairLocked(locked, 2, 1)).toBe(true);
    expect(coreKeyTimes(locked)).toEqual([0, 1, 2, 3]);
    expect(ClipCoreSchema.safeParse({ ...base, instances: [locked] }).success).toBe(true);
    const unlocked = toggleFrameLock(locked, 1, 2);
    expect(unlocked.frameLocks).toBeUndefined();
    expect(() => toggleFrameLock(instOf(base), 1, 1)).toThrow(/两个不同/);
    expect(ClipCoreSchema.safeParse({
      ...base,
      instances: [{ ...instOf(base), frameLocks: [{ a: 1, b: 2 }, { a: 4, b: 5.5 }] }],
    }).success).toBe(false);
    expect(ClipCoreSchema.safeParse({
      ...base,
      instances: [{ ...instOf(base), frameLocks: [{ a: 2, b: 1 }] }],
    }).success).toBe(false);
  });

  it('锁帧连成链时整组平移；movedFrameSelection 同步多选并把主帧放末尾', () => {
    let instance = instOf(clipOf());
    instance = toggleFrameLock(instance, 1, 2);
    instance = toggleFrameLock(instance, 2, 3);
    expect(frameLockCluster(instance, 1)).toEqual([1, 2, 3]);
    expect(movedFrameSelection(instance, 1, [1, 3], 0.5, 1.5)).toEqual([3.5, 1.5]);
  });
});

describe('锁帧 · 拖帧整组平移、间隔固定', () => {
  it('锁住动作起止帧：拖动一端整段平移，动作时长与锁帧间隔不变', () => {
    let clip = clipOf();
    const locked = toggleFrameLock(instOf(clip), 1, 2);
    clip = { ...clip, instances: [locked] };
    const moved = moveCorePoseKey(clip, 'cube', 1, 1.3);
    const cube = instOf(moved);
    expect(coreKeyTimes(cube)).toEqual([0, 1.3, 2.3, 3]);
    expect(isFramePairLocked(cube, 1.3, 2.3)).toBe(true);
    expect(cube.actionBlocks?.[0]).toMatchObject({ at: 1.3, dur: 1 });
    const yaw = cube.propTracks?.yaw ?? [];
    expect(yaw[0]).toEqual({ t: 1.3, v: 0 });
    expect(yaw.at(-1)).toEqual({ t: 2.3, v: 90 });
    expect(yaw.find((key) => key.t === 1.8)?.v).toBe(45);
    expect(cube.motion?.base?.x?.find((key) => key.t === 2.3)?.v).toBe(30);
    expect(cube.motion?.base?.x?.find((key) => key.t === 2)).toBeUndefined();
  });

  it('锁住的起止帧拖另一端也一样整组平移', () => {
    let clip = clipOf();
    clip = { ...clip, instances: [toggleFrameLock(instOf(clip), 1, 2)] };
    const moved = moveCorePoseKey(clip, 'cube', 2, 2.2);
    const cube = instOf(moved);
    expect(coreKeyTimes(cube)).toEqual([0, 1.2, 2.2, 3]);
    expect(cube.actionBlocks?.[0]).toMatchObject({ at: 1.2, dur: 1 });
    expect(cube.frameLocks).toEqual([{ a: 1.2, b: 2.2 }]);
  });

  it('锁帧组可以跨过其他帧；但撞到已有帧或推出存在区间仍拒绝', () => {
    let clip = clipOf();
    clip = { ...clip, instances: [toggleFrameLock(instOf(clip), 1, 2)] };
    const crossed = moveCorePoseKey(clip, 'cube', 2, 3.2);
    expect(coreKeyTimes(instOf(crossed))).toEqual([0, 2.2, 3, 3.2]);
    expect(instOf(crossed).actionBlocks?.[0]).toMatchObject({ at: 2.2, dur: 1 });
    expect(() => moveCorePoseKey(clip, 'cube', 1, 2)).toThrow(/已有帧/);
    expect(() => moveCorePoseKey(clip, 'cube', 1, 4.2)).toThrow(/超出实例存在区间/);
  });

  it('旧动作块 lockDur 迁移成 frameLocks 起止锁，拖动整段平移且不再保留块级 lockDur', () => {
    const base = clipOf();
    base.instances[0]!.actionBlocks![0]!.lockDur = true;
    const moved = moveCorePoseKey(base, 'cube', 1, 1.2);
    const cube = instOf(moved);
    expect(cube.actionBlocks?.[0]).toMatchObject({ at: 1.2, dur: 1 });
    expect(cube.actionBlocks?.[0]?.lockDur).toBeUndefined();
    expect(cube.frameLocks).toEqual([{ a: 1.2, b: 2.2 }]);
  });

  it('删掉锁帧中的一帧：只解除涉及它的锁，另一帧保留为普通帧', () => {
    let clip = clipOf();
    clip = { ...clip, instances: [toggleFrameLock(instOf(clip), 0, 3)] };
    const removed = removeCorePoseKey(clip, 'cube', 0);
    const cube = instOf(removed);
    expect(cube.frameLocks).toBeUndefined();
    expect(coreKeyTimes(cube)).toContain(3);
  });
});

describe('锁帧 · 加动作时已锁起止帧不允许自动缩帧', () => {
  it('同位置重烘动作且起止帧已锁：超出剩余区间时报错而不是缩帧', () => {
    const turn: ActionWrap = {
      id: 'turn', label: '翻转', dur: 1, lockDur: false, writes: ['yaw'],
      expr: (_t, base) => ({ yaw: base.yaw ?? 0 }),
    };
    let clip = bakeCoreAction(clipOf(), 'cube', turn, 4, 30, 1);
    clip = { ...clip, instances: [toggleFrameLock(instOf(clip), 4, 5)] };
    expect(() => bakeCoreAction(clip, 'cube', turn, 4, 30, 2)).toThrow(/超出实例存在区间.*锁定/);
  });
});
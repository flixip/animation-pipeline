// 统一帧模型：一帧 = 某一时刻实例的完整状态快照；动作起止是普通帧；拖/删帧操作整套状态。
import { describe, expect, it } from 'vitest';
import { ClipCoreSchema } from '../../contract/schema/clip-core';
import type { ClipCore, ClipInstance } from '../../contract/schema/clip-core';
import type { ActionWrap } from '../../contract/types';
import { coreKeyTimes } from '../../contract/core-motion';
import { evaluateCoreInstance, evaluateInstanceProps } from '../../runtime/core-eval';
import {
  CoreEditError,
  moveCorePoseKey,
  patchCoreExistence,
  removeCorePoseKey,
  writeCorePoseKey,
} from '../../host/app/core-edit';
import { bakeCoreAction, writeCorePropKey } from '../../host/app/core-prop-edit';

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
        pose: { arm: 5 },
        existence: { at: 0, dur: 5 },
        placement: { x: 10, y: 20, rot: 0, scale: 1 },
        motion: {
          base: {
            x: [
              { t: 0, v: 10 },
              { t: 2, v: 30 },
            ],
          },
          bones: {
            arm: [
              { t: 0, v: 5 },
              { t: 2, v: 25 },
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

const cubeOf = (clip: ClipCore): ClipInstance => clip.instances[0]!;
const throwIdle: ActionWrap = {
  id: 'idle', label: '待机', dur: 1, lockDur: false, writes: ['yaw'],
  expr: (_t, base) => ({ yaw: base.yaw ?? 0 }),
};

describe('统一帧 · coreKeyTimes 集合', () => {
  it('基础/骨/动作起止/块外手动属性键共用一个帧集合，块内 30fps 采样不算帧', () => {
    expect(coreKeyTimes(cubeOf(clipOf()))).toEqual([0, 1, 2, 3]);
  });
});

describe('统一帧 · 任何落帧都记录完整状态', () => {
  it('writeCorePoseKey 新帧补齐 base 四路 + 全部骨 + 全部属性，不只写给出的通道', () => {
    const next = writeCorePoseKey(clipOf(), 'cube', 1, { base: { x: 99 } });
    const cube = cubeOf(next);
    expect(cube.motion?.base?.x?.find((key) => key.t === 1)?.v).toBe(99);
    expect(cube.motion?.base?.y?.find((key) => key.t === 1)?.v).toBe(20);
    expect(cube.motion?.base?.rot?.find((key) => key.t === 1)?.v).toBe(0);
    expect(cube.motion?.base?.scale?.find((key) => key.t === 1)?.v).toBe(1);
    expect(cube.motion?.bones?.arm?.find((key) => key.t === 1)?.v).toBe(15);
    expect(cube.propTracks?.pitch?.find((key) => key.t === 1)?.v).toBe(40);
    expect(cube.propTracks?.yaw?.find((key) => key.t === 1)?.v).toBe(0);
  });

  it('writeCorePropKey 新帧补齐基础/骨姿态/其它属性', () => {
    const next = writeCorePropKey(clipOf(), 'cube', 4, 'yaw', 120);
    const cube = cubeOf(next);
    expect(cube.propTracks?.yaw?.find((key) => key.t === 4)?.v).toBe(120);
    expect(cube.propTracks?.pitch?.find((key) => key.t === 4)?.v).toBe(40);
    expect(cube.motion?.base?.x?.find((key) => key.t === 4)?.v).toBe(30);
    expect(cube.motion?.bones?.arm?.find((key) => key.t === 4)?.v).toBe(25);
    expect(coreKeyTimes(cube)).toContain(4);
  });

  it('bakeCoreAction 加动作就是加帧：起止帧补齐基础/骨姿态/其它属性快照', () => {
    const next = bakeCoreAction(clipOf(), 'cube', throwIdle, 4, 30, 1);
    const cube = cubeOf(next);
    const idle = cube.actionBlocks?.find((block) => block.actionId === 'idle');
    expect(idle).toMatchObject({ at: 4, dur: 1 });
    expect(cube.motion?.base?.x?.find((key) => key.t === 4)?.v).toBe(30);
    expect(cube.motion?.base?.x?.find((key) => key.t === 5)?.v).toBe(30);
    expect(cube.motion?.bones?.arm?.find((key) => key.t === 4)?.v).toBe(25);
    expect(cube.propTracks?.pitch?.find((key) => key.t === 4)?.v).toBe(40);
    expect(cube.propTracks?.pitch?.find((key) => key.t === 5)?.v).toBe(40);
    expect(coreKeyTimes(cube)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe('统一帧 · 拖帧整套状态一起走，动作起止帧同为普通帧', () => {
  it('拖动作起点帧：基础/骨/其它属性一起移动，动作块保持终点不变按比例伸缩', () => {
    const full = writeCorePoseKey(clipOf(), 'cube', 1, { base: { x: 99 } });
    const moved = moveCorePoseKey(full, 'cube', 1, 1.4);
    const cube = cubeOf(moved);
    expect(cube.actionBlocks?.[0]).toMatchObject({ at: 1.4, dur: 0.6 });
    const yaw = cube.propTracks?.yaw ?? [];
    expect(yaw[0]?.t).toBe(1.4);
    expect(yaw.at(-1)).toEqual({ t: 2, v: 90 });
    expect(yaw.find((key) => key.t === 1.7)?.v).toBe(45);
    expect(cube.motion?.base?.x?.find((key) => key.t === 1.4)?.v).toBe(99);
    expect(cube.motion?.base?.x?.find((key) => key.t === 1)).toBeUndefined();
    expect(cube.motion?.bones?.arm?.find((key) => key.t === 1.4)).toBeDefined();
    expect(cube.propTracks?.pitch?.find((key) => key.t === 1.4)?.v).toBe(40);
    expect(cube.propTracks?.pitch?.find((key) => key.t === 1)).toBeUndefined();
  });

  it('拖动作终点帧：起点不动，动作区间与内部键按比例缩放', () => {
    const full = writeCorePoseKey(clipOf(), 'cube', 2, { base: { y: 77 } });
    const moved = moveCorePoseKey(full, 'cube', 2, 1.8);
    const cube = cubeOf(moved);
    expect(cube.actionBlocks?.[0]).toMatchObject({ at: 1, dur: 0.8 });
    const yaw = cube.propTracks?.yaw ?? [];
    expect(yaw[0]).toEqual({ t: 1, v: 0 });
    expect(yaw.at(-1)?.t).toBe(1.8);
    expect(yaw.at(-1)?.v).toBe(90);
    expect(cube.motion?.base?.y?.find((key) => key.t === 1.8)?.v).toBe(77);
  });

  it('普通帧可以跨过其他帧：只把这一帧的状态搬到目标时刻，其他帧留在原地', () => {
    const full = writeCorePoseKey(clipOf(), 'cube', 0.5, { base: { x: 77 } });
    const moved = moveCorePoseKey(full, 'cube', 0.5, 2.5);
    const cube = cubeOf(moved);
    expect(coreKeyTimes(cube)).toEqual([0, 1, 2, 2.5, 3]);
    expect(cube.motion?.base?.x?.find((key) => key.t === 2.5)?.v).toBe(77);
    expect(cube.motion?.base?.x?.find((key) => key.t === 0.5)).toBeUndefined();
    expect(cube.motion?.base?.x?.find((key) => key.t === 0)?.v).toBe(10);
    expect(cube.motion?.base?.x?.find((key) => key.t === 2)?.v).toBe(30);
    const back = moveCorePoseKey(moved, 'cube', 2.5, 0.25);
    expect(coreKeyTimes(cubeOf(back))).toEqual([0, 0.25, 1, 2, 3]);
    expect(cubeOf(back).motion?.base?.x?.find((key) => key.t === 0.25)?.v).toBe(77);
  });

  it('动作起止帧不能互相跨过，也不能叠在已有帧同一时刻', () => {
    expect(() => moveCorePoseKey(clipOf(), 'cube', 1, 2.2)).toThrow(/起止帧不能互相跨过/);
    expect(() => moveCorePoseKey(clipOf(), 'cube', 0, 2)).toThrow(/已有帧/);
  });

  it('拖动作起点跨过区间里的手动帧：手动帧留在原地，动作内部采样键才按比例映射', () => {
    const seeded = writeCorePoseKey(clipOf(), 'cube', 1, { base: { x: 11 } });
    const manual = writeCorePropKey(seeded, 'cube', 1.5, 'yaw', 77);
    const moved = moveCorePoseKey(manual, 'cube', 1, 1.7);
    const cube = cubeOf(moved);
    expect(coreKeyTimes(cube)).toEqual([0, 1.5, 1.7, 2, 3]);
    expect(cube.actionBlocks?.[0]).toMatchObject({ at: 1.7, dur: 0.3 });
    expect(cube.propTracks?.yaw?.find((key) => key.t === 1.5)?.v).toBe(77);
    expect(cube.motion?.base?.x?.find((key) => key.t === 1.5)).toBeDefined();
    expect(cube.motion?.base?.x?.find((key) => key.t === 1.7)?.v).toBe(11);
  });

  it('动作定义 lockDur 先加动作再折成 frameLocks 起止锁（不再写块级 lockDur），拖动整段平移', () => {
    const lockedAction: ActionWrap = { ...throwIdle, lockDur: true };
    const baked = bakeCoreAction(clipOf(), 'cube', lockedAction, 4, 30, 1);
    const cube = cubeOf(baked);
    expect(cube.frameLocks).toEqual([{ a: 4, b: 5 }]);
    expect(cube.actionBlocks?.find((block) => block.actionId === 'idle')?.lockDur).toBeUndefined();
    const moved = cubeOf(moveCorePoseKey(baked, 'cube', 4, 3.8));
    expect(moved.actionBlocks?.find((block) => block.actionId === 'idle')).toMatchObject({ at: 3.8, dur: 1 });
    expect(moved.frameLocks).toEqual([{ a: 3.8, b: 4.8 }]);
  });
});

describe('统一帧 · 删帧整套状态一起删', () => {
  it('删普通帧：基础/骨/属性同一时刻的键一起删', () => {
    const full = writeCorePropKey(clipOf(), 'cube', 4, 'yaw', 120);
    const removed = removeCorePoseKey(full, 'cube', 4);
    const cube = cubeOf(removed);
    expect(coreKeyTimes(cube)).toEqual([0, 1, 2, 3]);
    expect(cube.motion?.base?.x?.find((key) => key.t === 4)).toBeUndefined();
    expect(cube.propTracks?.yaw?.find((key) => key.t === 4)).toBeUndefined();
    expect(cube.propTracks?.pitch?.find((key) => key.t === 4)).toBeUndefined();
  });

  it('删动作起止帧：连带删动作块与其区间内烘焙键，另一端帧作为普通帧保留', () => {
    const full = writeCorePropKey(clipOf(), 'cube', 4, 'yaw', 120);
    const removed = removeCorePoseKey(full, 'cube', 1);
    const cube = cubeOf(removed);
    expect(cube.actionBlocks).toBeUndefined();
    expect(cube.propTracks?.yaw?.some((key) => key.t >= 1 && key.t <= 2)).toBe(false);
    expect(cube.propTracks?.yaw?.find((key) => key.t === 4)?.v).toBe(120);
    expect(cube.motion?.base?.x?.find((key) => key.t === 1)).toBeUndefined();
    expect(cube.motion?.base?.x?.find((key) => key.t === 2)?.v).toBe(30);
    expect(coreKeyTimes(cube)).toEqual([0, 2, 3, 4]);
    expect(() => removeCorePoseKey(clipOf(), 'cube', 1.5)).toThrow(/没有关键帧/);
  });
});

describe('统一帧 · 存在区间校验仍看全状态最晚帧', () => {
  it('全状态帧快照不改变运行时求值结果', () => {
    const before = evaluateCoreInstance(cubeOf(clipOf()), 1.25);
    const full = writeCorePoseKey(clipOf(), 'cube', 1, { base: { x: 20 } });
    const after = evaluateCoreInstance(cubeOf(full), 1.25);
    expect(after?.base).toEqual(before?.base);
    expect(after?.pose).toEqual(before?.pose);
    expect(evaluateInstanceProps(cubeOf(full), 1.25)).toEqual(evaluateInstanceProps(cubeOf(clipOf()), 1.25));
    expect(() => patchCoreExistence(clipOf(), 'cube', { dur: 2.5 })).toThrow(CoreEditError);
  });
});
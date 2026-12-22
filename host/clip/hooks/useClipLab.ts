// CLIPLAB 的会话胶水（dev only）：把 `window.CLIPLAB` 接到 ClipShell 当前这一份状态 / useClip 写盘链上。
// 缓存约定：每次渲染重建 lab 对象并重新 expose，所有方法都从 `liveRef.current` 取最新状态；写操作等真实落盘回执，失败不写半截。
import { useEffect, useRef } from 'react';
import type { ClipCore, ClipInstance, CoreEase, CoreTransform } from '../../../contract/schema/clip-core.ts';
import { DEFAULT_FPS } from '../../../contract/schema/project.ts';
import type { BeatMap, Project } from '../../../contract/schema/project.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import { ProtoKindSchema } from '../../../contract/schema/primitives.ts';
import { coreKeyTimes } from '../../../contract/core-motion.ts';
import { evaluateCoreInstance } from '../../../runtime/core-eval.ts';
import { cameraBasePose, cameraPoseAt } from '../../../runtime/camera.ts';
import type { CameraPose } from '../../../runtime/camera.ts';
import { assertCodeSource } from '../../../contract/code-source.ts';
import { assertCodeExport } from '../../../runtime/interpreters/code.ts';
import { postJson } from '../../store/dispatch.ts';
import type { WriterTarget } from '../../store/dispatch.ts';
import { ikChainToTail, solvePoseTo } from '../../../runtime/pose.ts';
import {
  CoreEditError,
  moveCoreCameraKey,
  moveCorePoseKey,
  patchClipDuration,
  patchClipExit,
  patchCoreCard,
  patchCoreExistence,
  patchCoreFade,
  patchCorePlacement,
  patchCorePose,
  patchCoreSpec,
  patchCoreText,
  removeCoreCameraKey,
  removeCorePoseKey,
  setCoreCameraKeyEase,
  setCoreCameraStatic,
  setCoreKeyEase,
  writeCoreCameraKey,
  writeCorePoseKey,
} from '../../app/core-edit.ts';
import type { CameraPending } from '../clip-camera.ts';
import { clampCameraPose, focusCameraOnInstance } from '../clip-camera.ts';
import { pinPoseKey, pendingAt } from '../clip-pose.ts';
import type { PendingPose } from '../clip-pose.ts';
import { patchClipTransition } from '../clip-transition.ts';
import { cloneJson, messageOf, patchProjectFps, patchProjectOutput, removeInstance as removeClipInstance, round4 } from '../clip-ops.ts';
import {
  patchProjectAddBeat,
  patchProjectAutoFillClipBeats,
  patchProjectBeatMap,
  patchProjectBpm,
  patchProjectClearBeats,
  patchProjectGenerateBeats,
  patchProjectMoveBeat,
  patchProjectRemoveBeat,
  patchProjectSetBeatLoop,
} from '../beat-ops.ts';
import { DEFAULT_BEAT_BPM } from '../../../runtime/beat.ts';
import type { ClipSession, ClipWriteResult } from '../useClip.ts';
import type { ClipLab, ClipLabMutation, ClipLabState } from '../clip-lab.ts';
import { clearClipLab, exposeClipLab } from '../clip-lab.ts';
import { addLabCard, addLabInstance, addLabText, moveLabBlock } from '../lab/clip-lab-edit.ts';
import { frameSnapshot, instancesSnapshot, materialsSnapshot, timelineSnapshot } from '../lab/clip-lab-snapshot.ts';
import { searchClips } from '../clip-search.ts';
import { createAudioLabOps } from '../lab/clip-lab-audio.ts';

const EPS = 1e-6;
const EASES: readonly CoreEase[] = ['linear', 'inOut', 'hold'];
const TRANSFORM_KEYS = ['x', 'y', 'rot', 'scale'] as const;
const CAMERA_KEYS = ['cx', 'cy', 'zoom'] as const;

const fail = (error: unknown): ClipLabMutation => ({ ok: false, error: messageOf(error) });

const waitFor = (predicate: () => boolean, timeoutMs = 8000): Promise<boolean> =>
  new Promise((resolve) => {
    const started = performance.now();
    const tick = (): void => {
      if (predicate()) {
        resolve(true);
        return;
      }
      if (performance.now() - started > timeoutMs) {
        resolve(false);
        return;
      }
      setTimeout(tick, 16);
    };
    tick();
  });

export interface ClipLabContext {
  readonly project: Project;
  /** 成片总时长（秒）：按 BPM 生成拍点 / 加拍点校验范围用；未加载时为 0。 */
  readonly filmTotal: number;
  readonly prototypes: readonly Prototype[];
  readonly file: string | null;
  /** 当前 clip 在成片里的序号与全局起点秒数：自动补拍换算全局拍点用。 */
  readonly clipIndex: number;
  readonly clipStart: number;
  /** 全片 clip 文档缓存：searchClips（与左栏搜索同一核心）使用。 */
  readonly clipDocs: Readonly<Record<string, ClipCore>>;
  /** 搜索索引就绪度：loaded / total，供 state().clipIndex 报告给 agent。 */
  readonly clipIndexState: { readonly loaded: number; readonly total: number };
  readonly axis: 'main' | 'clip';
  readonly loading: boolean;
  readonly status: string;
  readonly error: string | null;
  readonly problem: string | null;
  readonly t: number;
  readonly filmT: number;
  readonly selectedAudio: { readonly scope: 'main' | 'clip'; readonly id: string } | null;
  readonly selectAudio: (scope: 'main' | 'clip', id: string | null) => void;
  readonly playing: boolean;
  readonly selectedId: string | null;
  readonly selectedBoneId: string | null;
  readonly selectedKey: number | null;
  readonly cameraSelected: boolean;
  readonly selectedCameraKey: number | null;
  readonly cameraFixed: boolean;
  readonly autoKey: boolean;
  readonly autoIk: boolean;
  readonly pending: PendingPose | null;
  readonly cameraPending: CameraPending | null;
  readonly session: ClipSession;
  readonly target: WriterTarget | null;
  readonly reloadScene?: () => Promise<void>;
  readonly setT: (t: number) => void;
  readonly setPlaying: (playing: boolean) => void;
  readonly setAxis: (axis: 'main' | 'clip') => void;
  readonly selectInstance: (id: string | null, fit?: boolean) => void;
  readonly selectCamera: () => void;
  readonly selectCameraKey: (key: number | null) => void;
  readonly setSelectedKey: (key: number | null) => void;
  readonly setSelectedBoneId: (id: string | null) => void;
  readonly setPending: (next: PendingPose | null) => void;
  readonly setCameraPending: (next: CameraPending | null) => void;
  readonly toggleAutoKey: (next: boolean) => void;
  readonly setAutoIk: (on: boolean) => void;
  readonly setClipPreview: (next: ClipCore | null) => void;
  readonly setProjectPreview: (next: Project | null) => void;
  readonly saveProject: (next: Project) => Promise<string>;
  /** 统一撤销（片段 + 拍点等工程编辑，按最后写盘顺序）；CLIPLAB.undo 走这里而不是裸 session.undo。 */
  readonly undo: () => Promise<{ ok: boolean; error?: string }>;
  readonly createClip: () => Promise<{ ok: true; file: string } | { ok: false; error: string }>;
  readonly enterClip: (file: string) => void;
  readonly setProblem: (message: string | null) => void;
}

function checkedTransformPatch(patch: Partial<CoreTransform>, label: string): void {
  if (patch === null || typeof patch !== 'object') throw new CoreEditError(`${label} 必须是对象`);
  for (const key of Object.keys(patch)) {
    if (!(TRANSFORM_KEYS as readonly string[]).includes(key)) {
      throw new CoreEditError(`${label} 有未知字段「${key}」：只支持 x / y / rot / scale`);
    }
  }
}

function checkedCameraPatch(patch: Partial<CameraPose>): void {
  if (patch === null || typeof patch !== 'object') throw new CoreEditError('镜头参数必须是对象');
  for (const key of Object.keys(patch)) {
    if (!(CAMERA_KEYS as readonly string[]).includes(key)) {
      throw new CoreEditError(`镜头参数有未知字段「${key}」：只支持 cx / cy / zoom`);
    }
  }
  for (const key of CAMERA_KEYS) {
    const value = patch[key];
    if (value !== undefined && !Number.isFinite(value)) {
      throw new CoreEditError(`镜头 ${key} 必须是有限数（${String(value)}）`);
    }
  }
}

function checkedEase(ease: CoreEase | undefined, label = 'ease'): CoreEase | undefined {
  if (ease === undefined) return undefined;
  if (!EASES.includes(ease)) throw new CoreEditError(`${label} 只能是 linear / inOut / hold（收到 ${String(ease)}）`);
  return ease;
}

function findInstance(clip: ClipCore, id: string): ClipInstance {
  const instance = clip.instances.find((item) => item.id === id);
  if (instance === undefined) throw new CoreEditError(`clip "${clip.id}" 里没有实例 "${id}"`);
  return instance;
}

function assertBonesExist(proto: Prototype | undefined, instance: ClipInstance, bones: Readonly<Record<string, number>>): void {
  const ids = Object.keys(bones);
  if (ids.length === 0) return;
  if (proto === undefined) throw new CoreEditError(`素材丢失：工程里找不到原型「${instance.proto}」`);
  if (proto.engine !== 'fig') throw new CoreEditError(`原型「${proto.kind}」不是带骨 fig 素材`);
  const known = new Set(proto.bones.map((bone) => bone.id));
  for (const id of ids) {
    if (!known.has(id)) {
      throw new CoreEditError(`原型「${proto.kind}」没有骨「${id}」（可用：${proto.bones.map((bone) => bone.id).join('、') || '无'}）`);
    }
  }
}

function toLocalTime(instance: ClipInstance, at: number, label = '时刻'): number {
  if (!Number.isFinite(at)) throw new CoreEditError(`${label} 必须是有限数（${at}）`);
  const start = instance.existence.at;
  const end = start + instance.existence.dur;
  if (at < start - EPS || at > end + EPS) {
    throw new CoreEditError(`${label} ${at}s 不在实例 "${instance.id}" 的存在区间 [${start}, ${end}] 内`);
  }
  return round4(Math.min(Math.max(at - start, 0), instance.existence.dur));
}

export function useClipLab(ctx: ClipLabContext): void {
  const liveRef = useRef(ctx);
  liveRef.current = ctx;
  /** project.json 的连续编辑本地最新值：saveProject 回来前下一次编辑接着它算，避免拿旧 prop。 */
  const projectRef = useRef(ctx.project);
  const lastProjectProp = useRef(ctx.project);
  if (lastProjectProp.current !== ctx.project) {
    lastProjectProp.current = ctx.project;
    projectRef.current = ctx.project;
  }
  /** 清掉所有未落盘预览层，再提交并等真实写盘回执。 */
  const commitNext = async (next: ClipCore, base: ClipCore, note: string): Promise<ClipLabMutation> => {
    if (next === base) return { ok: true, changed: false };
    const c = liveRef.current;
    c.setClipPreview(null);
    c.setPending(null);
    c.setCameraPending(null);
    const written: ClipWriteResult = await c.session.commit(next, note);
    if (!written.ok) return { ok: false, error: written.error ?? '写盘失败' };
    return { ok: true, changed: true };
  };

  const withClipEdit = async (
    make: (clip: ClipCore) => ClipCore,
    note: string,
  ): Promise<{ result: ClipLabMutation; next: ClipCore | null }> => {
    const clip = liveRef.current.session.current();
    if (clip === null) return { result: { ok: false, error: '当前没有打开片段' }, next: null };
    let next: ClipCore;
    try {
      next = make(clip);
    } catch (error) {
      return { result: fail(error), next: null };
    }
    const result = await commitNext(next, clip, note);
    return { result, next: result.ok ? next : null };
  };

  const withProjectEdit = async (
    make: (project: Project) => Project,
    note: string,
  ): Promise<ClipLabMutation> => {
    const c = liveRef.current;
    const base = projectRef.current;
    let next: Project;
    try {
      next = make(base);
    } catch (error) {
      return fail(error);
    }
    if (next === base) return { ok: true, changed: false };
    c.setProjectPreview(null);
    try {
      await c.saveProject(next);
      projectRef.current = next;
      void note;
      return { ok: true, changed: true };
    } catch (error) {
      projectRef.current = liveRef.current.project;
      return fail(error);
    }
  };

  /** 在浏览器里试编译一份 code.js 并校验默认导出；不写盘，供 registerMaterial 快速失败。 */
  async function validateMaterialModule(kind: string, source: string): Promise<void> {
    assertCodeSource(source, kind);
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    try {
      const mod = (await import(/* @vite-ignore */ url)) as { default?: unknown };
      assertCodeExport(mod.default, `原型 "${kind}" 的 code.js`);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const emptyTimeline = (t: number): ReturnType<ClipLab['timeline']> => ({
    clipId: '',
    duration: 0,
    t,
    lanes: [],
    camera: {
      active: false,
      hasKeys: false,
      base: { cx: 0, cy: 0, zoom: 1 },
      current: { cx: 0, cy: 0, zoom: 1 },
      keys: [],
      selectedKey: null,
    },
  });

  const lab: ClipLab = {
    ...createAudioLabOps({ live: () => liveRef.current, project: () => projectRef.current, withClipEdit, withProjectEdit }),
    // ── 只读 ──────────────────────────────────────────────────────────────
    state: (): ClipLabState => {
      const c = liveRef.current;
      const clip = c.session.current();
      return {
        file: c.file,
        clipId: clip?.id ?? null,
        loading: c.loading,
        axis: c.axis,
        t: c.t,
        duration: clip?.duration ?? 0,
        playing: c.playing,
        status: c.status,
        error: c.error,
        problem: c.problem,
        selectedId: c.selectedId,
        selectedBoneId: c.selectedBoneId,
        selectedKey: c.selectedKey,
        cameraSelected: c.cameraSelected,
        selectedCameraKey: c.selectedCameraKey,
        cameraFixed: c.cameraFixed,
        autoKey: c.autoKey,
        autoIk: c.autoIk,
        pending: c.pending === null ? null : { instanceId: c.pending.instanceId, localT: c.pending.localT },
        cameraPending:
          c.cameraPending === null
            ? null
            : { t: c.cameraPending.t, cx: c.cameraPending.cx, cy: c.cameraPending.cy, zoom: c.cameraPending.zoom },
        clips: c.project.clips.map((entry) => ({ clip: entry.clip, file: entry.file })),
        clipIndex: { loaded: c.clipIndexState.loaded, total: c.clipIndexState.total },
        project: {
          id: c.project.id,
          title: c.project.title,
          output: { w: c.project.output.w, h: c.project.output.h },
          fps: c.project.fps ?? DEFAULT_FPS,
          prototypes: c.project.prototypes.length,
        },
      };
    },
    clip: () => {
      const clip = liveRef.current.session.current();
      return clip === null ? null : cloneJson(clip);
    },
    project: () => cloneJson(projectRef.current),
    beatMap: () => {
      const map = projectRef.current.beats;
      return map === undefined ? null : cloneJson(map);
    },
    materials: () => materialsSnapshot(liveRef.current.prototypes),
    instances: () => {
      const c = liveRef.current;
      const clip = c.session.current();
      return clip === null ? [] : instancesSnapshot(clip, c.prototypes, c.selectedId);
    },
    timeline: () => {
      const c = liveRef.current;
      const clip = c.session.current();
      if (clip === null) return emptyTimeline(c.t);
      return timelineSnapshot(clip, projectRef.current, c.t, c.selectedCameraKey);
    },
    frame: (rawT) => {
      const c = liveRef.current;
      const clip = c.session.current();
      if (clip === null) return { ok: false, error: '当前没有打开片段' };
      return frameSnapshot(clip, projectRef.current, c.prototypes, rawT ?? c.t);
    },
    searchClips: (query) => searchClips(query, projectRef.current.clips, liveRef.current.clipDocs),

    // ── 会话 / 选中 ────────────────────────────────────────────────────────
    seek: (t) => {
      const c = liveRef.current;
      const clip = c.session.current();
      if (clip === null) return { ok: false, error: '当前没有打开片段' };
      if (!Number.isFinite(t)) return { ok: false, error: `播放头时刻必须是有限数（${t}）` };
      const value = Math.min(Math.max(t, 0), clip.duration);
      c.setPlaying(false);
      c.setT(value);
      return { ok: true, t: value };
    },
    selectInstance: (id) => {
      const c = liveRef.current;
      const clip = c.session.current();
      if (clip === null) return { ok: false, error: '当前没有打开片段' };
      if (id !== null) {
        try {
          findInstance(clip, id);
        } catch (error) {
          return fail(error);
        }
      }
      c.selectInstance(id);
      return { ok: true, id: id ?? undefined };
    },
    selectBone: (id) => {
      const c = liveRef.current;
      const clip = c.session.current();
      if (clip === null) return { ok: false, error: '当前没有打开片段' };
      if (id !== null) {
        if (c.selectedId === null) return { ok: false, error: '先选中一个带骨实例，再选骨' };
        try {
          const instance = findInstance(clip, c.selectedId);
          const proto = c.prototypes.find((item) => item.kind === instance.proto);
          assertBonesExist(proto, instance, { [id]: 1 });
        } catch (error) {
          return fail(error);
        }
      }
      c.setSelectedBoneId(id);
      return { ok: true, id: id ?? undefined };
    },
    selectKey: (instanceId, at) => {
      const c = liveRef.current;
      const clip = c.session.current();
      if (clip === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const instance = findInstance(clip, instanceId);
        if (at === null) {
          c.selectInstance(instanceId);
          return { ok: true, id: instanceId };
        }
        const localT = toLocalTime(instance, at);
        if (!coreKeyTimes(instance).some((key) => Math.abs(key - localT) <= EPS)) {
          throw new CoreEditError(`实例 "${instanceId}" 在局部 t=${localT}s 没有关键帧`);
        }
        c.selectInstance(instanceId);
        c.setSelectedKey(localT);
        return { ok: true, id: instanceId, keyT: localT, localT };
      } catch (error) {
        return fail(error);
      }
    },
    selectCameraKey: (t) => {
      const c = liveRef.current;
      const clip = c.session.current();
      if (clip === null) return { ok: false, error: '当前没有打开片段' };
      if (t !== null) {
        const rounded = round4(t);
        const exists = (clip.camera?.keys ?? []).some((key) => Math.abs(key.t - rounded) <= EPS);
        if (!exists) return { ok: false, error: `镜头在 t=${rounded}s 没有关键帧` };
        c.selectCamera();
        c.selectCameraKey(rounded);
        return { ok: true, keyT: rounded };
      }
      c.selectCamera();
      c.selectCameraKey(null);
      return { ok: true };
    },
    setAutoKey: (on) => {
      liveRef.current.toggleAutoKey(Boolean(on));
      return { ok: true };
    },
    setAutoIk: (on) => {
      liveRef.current.setAutoIk(Boolean(on));
      return { ok: true };
    },
    undo: async () => {
      const c = liveRef.current;
      c.setClipPreview(null);
      c.setProjectPreview(null);
      c.setPending(null);
      c.setCameraPending(null);
      const result = await c.undo();
      if (!result.ok) return { ok: false, error: result.error ?? '撤销失败' };
      c.setSelectedKey(null);
      c.setSelectedBoneId(null);
      return { ok: true };
    },
    newClip: async () => {
      const c = liveRef.current;
      const res = await c.createClip();
      if (!res.ok) return { ok: false, error: res.error };
      const entry = liveRef.current.project.clips.find((item) => item.file === res.file);
      if (entry === undefined) return { ok: false, error: `新建片段 ${res.file} 已写盘，但工程里没登记` };
      const ready = await waitFor(() => {
        const cur = liveRef.current;
        return cur.file === res.file && !cur.loading && cur.session.current()?.id === entry.clip;
      });
      if (!ready) return { ok: false, error: `新建片段 ${res.file} 已写盘，但界面读取超时` };
      return { ok: true, file: res.file, id: liveRef.current.session.current()?.id };
    },
    openClip: async (file) => {
      const c = liveRef.current;
      const entry = c.project.clips.find((item) => item.file === file);
      if (entry === undefined) {
        return { ok: false, error: `工程里没有登记片段文件「${file}」（已有：${c.project.clips.map((item) => item.file).join('、') || '无'}）` };
      }
      if (c.file === file && !c.loading && c.session.current()?.id === entry.clip) {
        return { ok: true, file, id: entry.clip };
      }
      c.enterClip(file);
      const ready = await waitFor(() => {
        const cur = liveRef.current;
        return cur.file === file && !cur.loading && cur.session.current()?.id === entry.clip;
      });
      if (!ready) return { ok: false, error: `打开片段 ${file} 超时或读取失败` };
      return { ok: true, file, id: entry.clip };
    },

    // ── 实例 / 固有素材 / 存在区间 ─────────────────────────────────────────
    addInstance: async (input) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      if (input === null || typeof input !== 'object') return { ok: false, error: 'addInstance 需要输入对象' };
      try {
        const proto = c.prototypes.find((item) => item.kind === input.proto);
        if (proto === undefined) {
          throw new CoreEditError(
            `工程里找不到原型「${String(input.proto)}」（已有：${c.prototypes.map((item) => item.kind).join('、') || '无'}）`,
          );
        }
        const at = input.at ?? c.t;
        const { clip: next, id } = addLabInstance(base, proto, projectRef.current, at, {
          ...(input.dur === undefined ? {} : { dur: input.dur }),
          ...(input.placement === undefined ? {} : { placement: input.placement }),
        });
        const result = await commitNext(next, base, `工具：加入 ${proto.kind}`);
        if (!result.ok) return result;
        liveRef.current.selectInstance(id);
        return { ...result, id };
      } catch (error) {
        return fail(error);
      }
    },
    addText: async (input = {}) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const at = input.at ?? c.t;
        const { clip: next, id } = addLabText(base, projectRef.current, at, input);
        const result = await commitNext(next, base, '工具：加入文字框');
        if (!result.ok) return result;
        const live = liveRef.current;
        live.selectInstance(id);
        if (live.axis === 'main') live.setAxis('clip');
        return { ...result, id };
      } catch (error) {
        return fail(error);
      }
    },
    addCard: async (input = {}) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const at = input.at ?? c.t;
        const { clip: next, id } = addLabCard(base, projectRef.current, at, input);
        const result = await commitNext(next, base, '工具：加入卡片');
        if (!result.ok) return result;
        const live = liveRef.current;
        live.selectInstance(id);
        if (live.axis === 'main') live.setAxis('clip');
        return { ...result, id };
      } catch (error) {
        return fail(error);
      }
    },
    removeInstance: async (id) => {
      const { result } = await withClipEdit(
        (clip) => {
          findInstance(clip, id);
          return removeClipInstance(clip, id);
        },
        `工具：删实例 ${id}`,
      );
      if (!result.ok) return result;
      const live = liveRef.current;
      if (live.selectedId === id) live.selectInstance(null);
      return { ...result, id };
    },
    setPlacement: async (id, patch) => {
      const { result } = await withClipEdit(
        (clip) => {
          const instance = findInstance(clip, id);
          if (coreKeyTimes(instance).length > 0) {
            throw new CoreEditError(`实例 "${id}" 已有关键帧，静态 placement 已锁定；请用 keyPose 改指定时刻的基础变换`);
          }
          checkedTransformPatch(patch, 'placement');
          return patchCorePlacement(clip, id, patch);
        },
        `工具：改 ${id} 基础姿态`,
      );
      return result;
    },
    setText: async (id, patch) => {
      const { result } = await withClipEdit((clip) => patchCoreText(clip, id, patch), `工具：改 ${id} 文字属性`);
      return result;
    },
    setCard: async (id, patch) => {
      const { result } = await withClipEdit((clip) => patchCoreCard(clip, id, patch), `工具：改 ${id} 卡片属性`);
      return result;
    },
    setSpec: async (id, patch) => {
      const { result } = await withClipEdit(
        (clip) => patchCoreSpec(clip, id, patch),
        `工具：改 ${id} 程序化素材参数 ${Object.keys(patch).join('/')}`,
      );
      return result;
    },
    registerMaterial: async ({ kind, source }) => {
      const c = liveRef.current;
      const target = c.target;
      if (target === null) return { ok: false, error: '当前没有 writer 目标，无法注册程序化素材' };
      try {
        if (typeof kind !== 'string' || kind.trim() === '') throw new CoreEditError('素材 kind 不能为空');
        if (typeof source !== 'string' || source.trim() === '') throw new CoreEditError('code.js 源码不能为空');
        const id = kind.trim();
        if (!ProtoKindSchema.safeParse(id).success) {
          throw new CoreEditError('素材名不合法：必须是非空的一层目录名（不能含 / 或 \\\\，不能首尾带空格）');
        }
        if (c.prototypes.some((proto) => proto.kind === id)) {
          throw new CoreEditError(`素材 "${id}" 已经有了：同一个工程里素材名不能重复`);
        }
        await validateMaterialModule(id, source);
        const written = await postJson(target, '/proto/code', { kind: id, source });
        const file = typeof written.file === 'string' ? written.file : undefined;
        await c.reloadScene?.();
        return { ok: true, changed: true, kind: id, ...(file === undefined ? {} : { file }) };
      } catch (error) {
        return fail(error);
      }
    },
    setExistence: async (id, patch) => {
      if (patch === null || typeof patch !== 'object' || (patch.at === undefined && patch.dur === undefined)) {
        return { ok: false, error: 'setExistence 至少给 at / dur 中的一个' };
      }
      const { result } = await withClipEdit(
        (clip) => patchCoreExistence(clip, id, patch),
        `工具：改 ${id} 存在区间`,
      );
      return { ...result, id };
    },
    setFade: async (id, side, dur, opacity) => {
      if (side !== 'enter' && side !== 'exit') return { ok: false, error: `side 只能是 enter / exit（收到 ${String(side)}）` };
      const { result } = await withClipEdit(
        (clip) => patchCoreFade(clip, id, side, dur, opacity),
        `工具：改 ${id} ${side === 'enter' ? '渐入' : '渐出'}`,
      );
      return { ...result, id };
    },
    moveBlock: async (id, patch) => {
      if (patch === null || typeof patch !== 'object') return { ok: false, error: 'moveBlock 需要 patch 对象' };
      const { result } = await withClipEdit(
        (clip) => moveLabBlock(clip, id, patch),
        `工具：移动存在块 ${id}`,
      );
      return { ...result, id };
    },

    // ── 姿态 / 关键帧 / IK ─────────────────────────────────────────────────
    setPose: async (id, patch) => {
      const { result } = await withClipEdit(
        (clip) => {
          const instance = findInstance(clip, id);
          if (coreKeyTimes(instance).length > 0) {
            throw new CoreEditError(`实例 "${id}" 已有关键帧，静态骨姿态已锁定；请用 keyPose 写指定时刻的骨角度`);
          }
          const proto = liveRef.current.prototypes.find((item) => item.kind === instance.proto);
          assertBonesExist(proto, instance, patch);
          return patchCorePose(clip, id, patch);
        },
        `工具：改 ${id} 静态骨姿态`,
      );
      return { ...result, id };
    },
    keyPose: async (id, at, pose, opts = {}) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const instance = findInstance(base, id);
        const proto = c.prototypes.find((item) => item.kind === instance.proto);
        const basePatch = pose?.base;
        const bonePatch = pose?.bones;
        if (basePatch !== undefined) checkedTransformPatch(basePatch, 'pose.base');
        if (bonePatch !== undefined) assertBonesExist(proto, instance, bonePatch);
        const hasBase = basePatch !== undefined && Object.keys(basePatch).length > 0;
        const hasBones = bonePatch !== undefined && Object.keys(bonePatch).length > 0;
        if (!hasBase && !hasBones) throw new CoreEditError('关键帧没有给出任何通道的值（base 与 bones 都是空的）');
        const ease = checkedEase(opts.ease);
        const localT = toLocalTime(instance, at, '关键帧时刻');
        const next = writeCorePoseKey(
          base,
          id,
          localT,
          {
            ...(hasBase ? { base: basePatch } : {}),
            ...(hasBones ? { bones: bonePatch } : {}),
          },
          ease,
        );
        const result = await commitNext(next, base, `工具：写 ${id} 关键帧 @ ${localT}s`);
        if (!result.ok) return result;
        const live = liveRef.current;
        live.selectInstance(id);
        live.setSelectedKey(localT);
        return { ...result, id, keyT: localT, localT };
      } catch (error) {
        return fail(error);
      }
    },
    pinPose: async (id, at) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const instance = findInstance(base, id);
        const proto = c.prototypes.find((item) => item.kind === instance.proto);
        const localT = toLocalTime(instance, at ?? c.t, '关键帧时刻');
        const pending = pendingAt(c.pending, id, localT);
        const { clip: next } = pinPoseKey(base, instance, proto, localT, pending);
        const result = await commitNext(next, base, `工具：${id} 打关键帧 @ ${localT}s`);
        if (!result.ok) return result;
        const live = liveRef.current;
        live.selectInstance(id);
        live.setSelectedKey(localT);
        return { ...result, id, keyT: localT, localT };
      } catch (error) {
        return fail(error);
      }
    },
    moveKey: async (id, from, to) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const instance = findInstance(base, id);
        const localFrom = toLocalTime(instance, from, '原关键帧时刻');
        const localTo = toLocalTime(instance, to, '目标关键帧时刻');
        // 提交是乐观更新：旧时刻的选中键会在 React 渲染时被「关键帧不存在」effect 清掉，
        // 所以要在提交前记住「原本选中的就是这一颗」，落盘后再把选中跟随到新时刻。
        const wasSelected =
          c.selectedId === id && c.selectedKey !== null && Math.abs(c.selectedKey - localFrom) <= EPS;
        const next = moveCorePoseKey(base, id, localFrom, localTo);
        const result = await commitNext(next, base, `工具：挪 ${id} 关键帧 ${localFrom}s → ${localTo}s`);
        if (!result.ok) return result;
        const live = liveRef.current;
        if (wasSelected) live.setSelectedKey(localTo);
        return { ...result, id, keyT: localTo, localT: localTo };
      } catch (error) {
        return fail(error);
      }
    },
    removeKey: async (id, at) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const instance = findInstance(base, id);
        const localT = toLocalTime(instance, at, '关键帧时刻');
        const next = removeCorePoseKey(base, id, localT);
        const result = await commitNext(next, base, `工具：删 ${id} 关键帧 @ ${localT}s`);
        if (!result.ok) return result;
        const live = liveRef.current;
        if (live.selectedId === id && live.selectedKey !== null && Math.abs(live.selectedKey - localT) <= EPS) {
          live.setSelectedKey(null);
        }
        return { ...result, id, keyT: localT, localT };
      } catch (error) {
        return fail(error);
      }
    },
    setKeyEase: async (id, at, ease) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const instance = findInstance(base, id);
        const checked = checkedEase(ease) as CoreEase;
        const localT = toLocalTime(instance, at, '关键帧时刻');
        const next = setCoreKeyEase(base, id, localT, checked);
        const result = await commitNext(next, base, `工具：改 ${id} 关键帧 ease @ ${localT}s`);
        return { ...result, id, keyT: localT, localT };
      } catch (error) {
        return fail(error);
      }
    },
    resetPose: async (id, at) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const instance = findInstance(base, id);
        const proto = c.prototypes.find((item) => item.kind === instance.proto);
        if (proto === undefined) throw new CoreEditError(`素材丢失：工程里找不到原型「${instance.proto}」`);
        if (proto.engine !== 'fig') throw new CoreEditError(`原型「${proto.kind}」不是带骨 fig 素材，没有骨可复位`);
        if (proto.bones.length === 0) throw new CoreEditError(`原型「${proto.kind}」没有骨，无需复位骨姿态`);
        const zeros: Record<string, number> = {};
        for (const bone of proto.bones) zeros[bone.id] = 0;
        const hasKeys = coreKeyTimes(instance).length > 0;
        if (!hasKeys && at === undefined) {
          const next = patchCorePose(base, id, zeros);
          const result = await commitNext(next, base, `工具：复位 ${id} 静态骨姿态`);
          if (!result.ok) return result;
          return { ...result, id, mode: 'static' as const };
        }
        const localT = toLocalTime(instance, at ?? c.t, '关键帧时刻');
        const next = writeCorePoseKey(base, id, localT, { bones: zeros });
        const result = await commitNext(next, base, `工具：复位 ${id} 骨姿态 @ ${localT}s`);
        if (!result.ok) return result;
        const live = liveRef.current;
        live.selectInstance(id);
        live.setSelectedKey(localT);
        return { ...result, id, keyT: localT, localT, mode: 'key' as const };
      } catch (error) {
        return fail(error);
      }
    },
    solveIk: async (id, boneId, target, at) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const instance = findInstance(base, id);
        const proto = c.prototypes.find((item) => item.kind === instance.proto);
        if (proto === undefined) throw new CoreEditError(`素材丢失：工程里找不到原型「${instance.proto}」`);
        if (proto.engine !== 'fig') throw new CoreEditError(`原型「${proto.kind}」不是带骨 fig 素材`);
        if (!proto.bones.some((bone) => bone.id === boneId)) {
          throw new CoreEditError(`原型「${proto.kind}」没有骨「${boneId}」`);
        }
        if (target === null || typeof target !== 'object' || !Number.isFinite(target.x) || !Number.isFinite(target.y)) {
          throw new CoreEditError('IK 目标 target 必须是 { x, y } 有限数（原型局部坐标）');
        }
        const chain = ikChainToTail(proto, boneId);
        if (chain.length < 2) {
          throw new CoreEditError(`骨「${boneId}」不是可自动成链的单链尾（需要至少 2 节骨，且没有非零长子骨）`);
        }
        const localT = toLocalTime(instance, at ?? c.t, '关键帧时刻');
        const state = evaluateCoreInstance(instance, instance.existence.at + localT);
        const currentPose = state?.pose ?? instance.pose ?? {};
        const solved = solvePoseTo(proto, currentPose, chain, target);
        const bones: Record<string, number> = {};
        for (const bone of chain) bones[bone] = solved[bone] ?? 0;
        const next = writeCorePoseKey(base, id, localT, { bones });
        const result = await commitNext(next, base, `工具：IK ${id} ${boneId} @ ${localT}s`);
        if (!result.ok) return result;
        const live = liveRef.current;
        live.selectInstance(id);
        live.setSelectedKey(localT);
        return { ...result, id, keyT: localT, localT, pose: bones };
      } catch (error) {
        return fail(error);
      }
    },

    // ── 镜头轨道 ───────────────────────────────────────────────────────────
    setCameraStatic: async (patch) => {
      try {
        checkedCameraPatch(patch);
      } catch (error) {
        return fail(error);
      }
      const { result } = await withClipEdit((clip) => {
        const project = projectRef.current;
        const cur = cameraBasePose(clip, project);
        const merged: CameraPose = {
          cx: patch.cx ?? cur.cx,
          cy: patch.cy ?? cur.cy,
          zoom: patch.zoom ?? cur.zoom,
        };
        return setCoreCameraStatic(clip, clampCameraPose(merged));
      }, '工具：改镜头静态机位');
      return result;
    },
    keyCamera: async (t, patch, ease) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        if (!Number.isFinite(t)) throw new CoreEditError(`镜头时刻必须是有限数（${t}）`);
        checkedCameraPatch(patch);
        const checked = checkedEase(ease);
        const project = projectRef.current;
        const cur = cameraPoseAt(base, project, t);
        const merged: CameraPose = {
          cx: patch.cx ?? cur.cx,
          cy: patch.cy ?? cur.cy,
          zoom: patch.zoom ?? cur.zoom,
        };
        const next = writeCoreCameraKey(base, t, clampCameraPose(merged), checked);
        const result = await commitNext(next, base, `工具：写镜头帧 @ ${round4(t)}s`);
        if (!result.ok) return result;
        const keyT = Math.min(Math.max(round4(t), 0), base.duration);
        const live = liveRef.current;
        live.selectCamera();
        live.selectCameraKey(keyT);
        return { ...result, keyT, t: keyT };
      } catch (error) {
        return fail(error);
      }
    },
    moveCameraKey: async (from, to) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const fromT = round4(from);
        const toT = round4(to);
        const wasSelected =
          c.cameraSelected && c.selectedCameraKey !== null && Math.abs(c.selectedCameraKey - fromT) <= EPS;
        const next = moveCoreCameraKey(base, from, to);
        const result = await commitNext(next, base, `工具：挪镜头帧 ${fromT}s → ${toT}s`);
        if (!result.ok) return result;
        const live = liveRef.current;
        if (wasSelected) live.selectCameraKey(toT);
        return { ...result, keyT: toT, t: toT };
      } catch (error) {
        return fail(error);
      }
    },
    removeCameraKey: async (t) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const rounded = round4(t);
        const next = removeCoreCameraKey(base, t);
        const result = await commitNext(next, base, `工具：删镜头帧 @ ${rounded}s`);
        if (!result.ok) return result;
        const live = liveRef.current;
        if (live.selectedCameraKey !== null && Math.abs(live.selectedCameraKey - rounded) <= EPS) {
          live.selectCameraKey(null);
        }
        return { ...result, keyT: rounded, t: rounded };
      } catch (error) {
        return fail(error);
      }
    },
    setCameraKeyEase: async (t, ease) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const checked = checkedEase(ease) as CoreEase;
        const next = setCoreCameraKeyEase(base, t, checked);
        const result = await commitNext(next, base, `工具：改镜头帧 ease @ ${round4(t)}s`);
        return { ...result, keyT: round4(t) };
      } catch (error) {
        return fail(error);
      }
    },
    focusCamera: async (instanceId, at) => {
      const c = liveRef.current;
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const time = at ?? c.t;
        if (!Number.isFinite(time)) throw new CoreEditError(`聚焦时刻必须是有限数（${time}）`);
        const resultFocus = focusCameraOnInstance(base, projectRef.current, c.prototypes, instanceId, time);
        const result = await commitNext(resultFocus.clip, base, `工具：镜头聚焦 ${instanceId} @ ${resultFocus.keyT}s`);
        if (!result.ok) return result;
        const live = liveRef.current;
        live.selectCamera();
        live.selectCameraKey(resultFocus.keyT);
        return { ...result, id: instanceId, keyT: resultFocus.keyT, t: resultFocus.keyT };
      } catch (error) {
        return fail(error);
      }
    },

    // ── 片段 / 工程 ────────────────────────────────────────────────────────
    setClipDuration: async (duration) => {
      const { result } = await withClipEdit((clip) => patchClipDuration(clip, duration), `工具：改片段时长 ${duration}s`);
      return result;
    },
    setClipExit: async (exit) => {
      if (exit === null || typeof exit !== 'object') return { ok: false, error: 'exit 必须是 { kind: "cut" } 或 { kind: "fade", dur }' };
      const { result } = await withClipEdit((clip) => patchClipExit(clip, exit), '工具：改片段出口');
      return result;
    },
    setClipTransition: async (next) => {
      const { result } = await withClipEdit((clip) => patchClipTransition(clip, next ?? null), '工具：改入口转场');
      return result;
    },
    setProjectOutput: async (w, h) => {
      const c = liveRef.current;
      try {
        const next = patchProjectOutput(projectRef.current, w, h);
        c.setProjectPreview(null);
        await c.saveProject(next);
        projectRef.current = next;
        return { ok: true, changed: true };
      } catch (error) {
        projectRef.current = liveRef.current.project;
        return fail(error);
      }
    },
    setProjectFps: async (fps) => {
      const c = liveRef.current;
      try {
        const next = patchProjectFps(projectRef.current, fps);
        c.setProjectPreview(null);
        await c.saveProject(next);
        projectRef.current = next;
        return { ok: true, changed: true };
      } catch (error) {
        projectRef.current = liveRef.current.project;
        return fail(error);
      }
    },

    // ── 项目级节拍 ──────────────────────────────────────────────────────────
    setBeatMap: async (input: BeatMap) => withProjectEdit((project) => patchProjectBeatMap(project, input), '工具：写入拍点表'),
    setBpm: async (bpm) => withProjectEdit((project) => patchProjectBpm(project, bpm), `工具：改 BPM ${bpm}`),
    generateBeats: async (bpm) => {
      const value = bpm ?? projectRef.current.beats?.bpm ?? DEFAULT_BEAT_BPM;
      return withProjectEdit(
        (project) => patchProjectGenerateBeats(project, value, liveRef.current.filmTotal),
        `工具：按 ${value} BPM 生成拍点`,
      );
    },
    addBeat: async (at) =>
      withProjectEdit((project) => patchProjectAddBeat(project, at, liveRef.current.filmTotal), `工具：加拍点 ${at}s`),
    moveBeat: async (from, to) =>
      withProjectEdit((project) => patchProjectMoveBeat(project, from, to, liveRef.current.filmTotal), `工具：移动拍点 ${from}→${to}s`),
    removeBeat: async (at) => withProjectEdit((project) => patchProjectRemoveBeat(project, at), `工具：删拍点 ${at}s`),
    setBeatLoop: async (at, loop) =>
      withProjectEdit(
        (project) => patchProjectSetBeatLoop(project, at, loop),
        loop ? `工具：${at.toFixed(3)}s 设为循环拍点` : `工具：取消 ${at.toFixed(3)}s 循环拍点`,
      ),
    autoFillClipBeats: async () => {
      const clip = liveRef.current.session.current();
      if (clip === null) return { ok: false, error: '当前没有打开片段' };
      return withProjectEdit(
        (project) =>
          patchProjectAutoFillClipBeats(project, clip, liveRef.current.clipIndex, liveRef.current.clipStart),
        `工具：自动补拍 ${clip.id}`,
      );
    },
    clearBeats: async () => withProjectEdit((project) => patchProjectClearBeats(project), '工具：清空拍点'),
  };

  useEffect(() => {
    exposeClipLab(lab);
    return () => {
      clearClipLab();
    };
  });
}
// CLIPLAB 音频操作（agent 工具）：主轨 project.mainAudio / 当前 clip 子轨 clip.audio。
// 复用 UI 同一套纯编辑函数（audio-edit / audio-import / audio-beat）与写盘链；每次写 = 一步撤销。
import type { CoreAudioBlock } from '../../../contract/schema/audio.ts';
import type { ClipCore } from '../../../contract/schema/clip-core.ts';
import type { Project } from '../../../contract/schema/project.ts';
import { beatTimesInClip, beatTimesOf, nearestBeat } from '../../../runtime/beat.ts';
import type {
  ClipLab,
  ClipLabAddAudioInput,
  ClipLabAlignAudioOptions,
  ClipLabAudioScope,
  ClipLabMutation,
} from '../clip-lab.ts';
import { AudioEditError, newAudioBlock, nextAudioId, withClipAudio, withProjectAudio } from '../audio-base.ts';
import type { AudioPatch } from '../audio-base.ts';
import { patchClipAudio, patchMainAudio, removeClipAudio, removeMainAudio } from '../audio-edit.ts';
import { alignClipAudioToBeats, alignMainAudioToBeats } from '../audio-beat.ts';
import { importClipAudioSource, importMainAudioSource } from '../audio-import.ts';
import { clipAudioOf, mainAudioOf } from '../audio-read.ts';
import { roundT } from '../clip-ops.ts';

const ADD_KEYS = ['scope', 'id', 'at', 'dur', 'src', 'sourceDur', 'srcOffset', 'volume', 'muted', 'snapToBeat'] as const;
const PATCH_KEYS = ['src', 'at', 'dur', 'srcOffset', 'volume', 'muted', 'sourceDur'] as const;
const ALIGN_KEYS = ['ids', 'tolerance'] as const;

interface AudioLabDeps {
  readonly live: () => {
    readonly axis: 'main' | 'clip';
    readonly t: number;
    readonly filmT: number;
    readonly project: Project;
    readonly clipStart: number;
    readonly selectedAudio: { readonly scope: ClipLabAudioScope; readonly id: string } | null;
    readonly selectAudio: (scope: ClipLabAudioScope, id: string | null) => void;
    readonly session: { current(): ClipCore | null };
  };
  readonly project: () => Project;
  readonly withClipEdit: (
    make: (clip: ClipCore) => ClipCore,
    note: string,
  ) => Promise<{ readonly result: ClipLabMutation; readonly next: ClipCore | null }>;
  readonly withProjectEdit: (make: (project: Project) => Project, note: string) => Promise<ClipLabMutation>;
}

type AudioLab = Pick<
  ClipLab,
  'addAudio' | 'importAudio' | 'setAudio' | 'removeAudio' | 'selectAudio' | 'alignAudioToBeats'
>;

function fail(error: unknown): ClipLabMutation {
  return { ok: false, error: error instanceof Error ? error.message : String(error) };
}

function assertObject(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new AudioEditError(`${label} 必须是对象`);
  }
  return value as Record<string, unknown>;
}

function assertKnownKeys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new AudioEditError(`${label} 有未知字段「${key}」：只支持 ${allowed.join(' / ')}`);
  }
}

function resolveScope(raw: unknown, fallback: 'main' | 'clip'): ClipLabAudioScope {
  const scope = raw ?? fallback;
  if (scope !== 'main' && scope !== 'clip') {
    throw new AudioEditError(`scope 只能是 "main" 或 "clip"（收到 ${String(scope)}）`);
  }
  return scope;
}

function scopeLabel(scope: ClipLabAudioScope): string {
  return scope === 'main' ? '主轨' : '子轨';
}

function localBeatsOf(globalBeats: readonly number[], clipStart: number, clip: ClipCore | null): readonly number[] {
  return clip === null ? [] : beatTimesInClip(globalBeats, clipStart, clip.duration);
}

function buildNewBlock(id: string, at: number, input: ClipLabAddAudioInput): CoreAudioBlock {
  const overrides: Partial<Omit<CoreAudioBlock, 'id' | 'at'>> = {};
  const src = input.src ?? '';
  if (src !== '') {
    const sourceDur = input.sourceDur;
    if (typeof sourceDur !== 'number' || !Number.isFinite(sourceDur) || sourceDur <= 0) {
      throw new AudioEditError('带路径加音频需要 sourceDur（源音频时长秒）；也可以先加空占位再用 importAudio 导入');
    }
    overrides.src = src;
    overrides.sourceDur = sourceDur;
    overrides.dur = input.dur ?? sourceDur;
    overrides.srcOffset = input.srcOffset ?? 0;
  } else {
    if (input.sourceDur !== undefined) throw new AudioEditError('空占位不能带 sourceDur；等 importAudio 导入真实路径时再填');
    if (input.srcOffset !== undefined) throw new AudioEditError('空占位不能带 srcOffset；等 importAudio 导入真实路径时再填');
    if (input.dur !== undefined) overrides.dur = input.dur;
  }
  if (input.volume !== undefined) overrides.volume = input.volume;
  if (input.muted !== undefined) overrides.muted = input.muted;
  return newAudioBlock(id, at, overrides);
}

function checkedAudioPatch(raw: AudioPatch): AudioPatch {
  const record = assertObject(raw, 'setAudio 的 patch');
  assertKnownKeys(record, PATCH_KEYS, 'setAudio 的 patch');
  return raw;
}

function checkedAlignOptions(raw: ClipLabAlignAudioOptions | undefined): ClipLabAlignAudioOptions {
  if (raw === undefined) return {};
  const record = assertObject(raw, 'alignAudioToBeats 的 options');
  assertKnownKeys(record, ALIGN_KEYS, 'alignAudioToBeats 的 options');
  if (raw.ids !== undefined && (!Array.isArray(raw.ids) || raw.ids.some((id) => typeof id !== 'string' || id === ''))) {
    throw new AudioEditError('alignAudioToBeats 的 ids 必须是非空字符串数组');
  }
  if (raw.tolerance !== undefined && (!Number.isFinite(raw.tolerance) || raw.tolerance < 0)) {
    throw new AudioEditError('alignAudioToBeats 的 tolerance 必须是非负有限数（秒）');
  }
  return raw;
}

function addAudioOp(deps: AudioLabDeps): AudioLab['addAudio'] {
  return async (rawInput = {}) => {
    const c = deps.live();
    try {
      const input = assertObject(rawInput, 'addAudio 参数') as ClipLabAddAudioInput;
      assertKnownKeys(input as Record<string, unknown>, ADD_KEYS, 'addAudio 参数');
      const scope = resolveScope(input.scope, c.axis);
      const clip = scope === 'clip' ? c.session.current() : null;
      if (scope === 'clip' && clip === null) return { ok: false, error: '当前没有打开片段，不能加子轨音频' };
      let at = input.at ?? (scope === 'main' ? c.filmT : c.t);
      if (!Number.isFinite(at)) throw new AudioEditError(`音频起点必须是有限数（${String(at)}）`);
      if (input.snapToBeat === true) {
        const beats = beatTimesOf(deps.project().beats);
        const near = nearestBeat(at, scope === 'main' ? beats : localBeatsOf(beats, c.clipStart, clip));
        if (near !== null) at = near.beat;
      }
      const existing = scope === 'main' ? mainAudioOf(deps.project()) : clipAudioOf(clip);
      const id = input.id ?? nextAudioId(existing);
      if (existing.some((block) => block.id === id)) throw new AudioEditError(`${scopeLabel(scope)}已有音频块「${id}」`);
      const block = buildNewBlock(id, at, input);
      const note = `工具：加${scopeLabel(scope)}音频 ${id}`;
      if (scope === 'main') {
        const result = await deps.withProjectEdit(
          (project) => withProjectAudio(project, [...mainAudioOf(project), block]),
          note,
        );
        if (!result.ok) return result;
        c.selectAudio('main', id);
        return { ...result, id, scope };
      }
      const { result } = await deps.withClipEdit((base) => {
        const next = withClipAudio(base, [...clipAudioOf(base), block]);
        return { ...next, duration: roundT(Math.max(base.duration, block.at + block.dur)) };
      }, note);
      if (!result.ok) return result;
      c.selectAudio('clip', id);
      return { ...result, id, scope };
    } catch (error) {
      return fail(error);
    }
  };
}

function importAudioOp(deps: AudioLabDeps): AudioLab['importAudio'] {
  return async (rawScope, id, src, sourceDur) => {
    const c = deps.live();
    try {
      const scope = resolveScope(rawScope, c.axis);
      if (typeof id !== 'string' || id === '') throw new AudioEditError('importAudio 需要音频块 id');
      const note = `工具：导入${scopeLabel(scope)}音频 ${id}`;
      if (scope === 'main') {
        const result = await deps.withProjectEdit(
          (project) => importMainAudioSource(project, id, src, sourceDur),
          note,
        );
        if (!result.ok) return result;
        c.selectAudio('main', id);
        return { ...result, id, scope };
      }
      const { result } = await deps.withClipEdit((clip) => importClipAudioSource(clip, id, src, sourceDur), note);
      if (!result.ok) return result;
      c.selectAudio('clip', id);
      return { ...result, id, scope };
    } catch (error) {
      return fail(error);
    }
  };
}

function setAudioOp(deps: AudioLabDeps): AudioLab['setAudio'] {
  return async (rawScope, id, rawPatch) => {
    const c = deps.live();
    try {
      const scope = resolveScope(rawScope, c.axis);
      if (typeof id !== 'string' || id === '') throw new AudioEditError('setAudio 需要音频块 id');
      const patch = checkedAudioPatch(rawPatch);
      const note = `工具：改${scopeLabel(scope)}音频 ${id}`;
      if (scope === 'main') {
        const result = await deps.withProjectEdit((project) => patchMainAudio(project, id, patch), note);
        return result.ok ? { ...result, id, scope } : result;
      }
      const { result } = await deps.withClipEdit((clip) => patchClipAudio(clip, id, patch), note);
      return result.ok ? { ...result, id, scope } : result;
    } catch (error) {
      return fail(error);
    }
  };
}

function removeAudioOp(deps: AudioLabDeps): AudioLab['removeAudio'] {
  return async (rawScope, id) => {
    const c = deps.live();
    try {
      const scope = resolveScope(rawScope, c.axis);
      if (typeof id !== 'string' || id === '') throw new AudioEditError('removeAudio 需要音频块 id');
      const note = `工具：删${scopeLabel(scope)}音频 ${id}`;
      if (scope === 'main') {
        const result = await deps.withProjectEdit((project) => removeMainAudio(project, id), note);
        if (result.ok && c.selectedAudio?.scope === 'main' && c.selectedAudio.id === id) c.selectAudio('main', null);
        return result.ok ? { ...result, id, scope } : result;
      }
      const { result } = await deps.withClipEdit((clip) => removeClipAudio(clip, id), note);
      if (result.ok && c.selectedAudio?.scope === 'clip' && c.selectedAudio.id === id) c.selectAudio('clip', null);
      return result.ok ? { ...result, id, scope } : result;
    } catch (error) {
      return fail(error);
    }
  };
}

function selectAudioOp(deps: AudioLabDeps): AudioLab['selectAudio'] {
  return (rawScope, id) => {
    const c = deps.live();
    try {
      const scope = resolveScope(rawScope, c.axis);
      if (id !== null) {
        const blocks = scope === 'main' ? mainAudioOf(deps.project()) : clipAudioOf(c.session.current());
        if (!blocks.some((block) => block.id === id)) throw new AudioEditError(`${scopeLabel(scope)}找不到音频块「${id}」`);
      }
      c.selectAudio(scope, id);
      return { ok: true, id: id ?? undefined, scope };
    } catch (error) {
      return fail(error);
    }
  };
}

function alignAudioToBeatsOp(deps: AudioLabDeps): AudioLab['alignAudioToBeats'] {
  return async (rawScope, rawOptions) => {
    const c = deps.live();
    try {
      const scope = resolveScope(rawScope, c.axis);
      const options = checkedAlignOptions(rawOptions);
      const globalBeats = beatTimesOf(deps.project().beats);
      if (globalBeats.length === 0) throw new AudioEditError('当前工程没有拍点，无法对拍');
      let moved = 0;
      if (scope === 'main') {
        const result = await deps.withProjectEdit((project) => {
          const aligned = alignMainAudioToBeats(project, globalBeats, options);
          moved = aligned.moved;
          return aligned.changed ? aligned.project : project;
        }, `工具：主轨音频对拍（${options.ids?.length ?? '全部'} 块）`);
        return result.ok ? { ...result, moved, scope } : result;
      }
      if (c.session.current() === null) return { ok: false, error: '当前没有打开片段' };
      const { result } = await deps.withClipEdit((clip) => {
        const localBeats = localBeatsOf(globalBeats, c.clipStart, clip);
        if (localBeats.length === 0) throw new AudioEditError('本段没有拍点，无法对拍');
        const aligned = alignClipAudioToBeats(clip, localBeats, options);
        moved = aligned.moved;
        return aligned.changed ? aligned.clip : clip;
      }, '工具：子轨音频对拍');
      return result.ok ? { ...result, moved, scope } : result;
    } catch (error) {
      return fail(error);
    }
  };
}

export function createAudioLabOps(deps: AudioLabDeps): AudioLab {
  return {
    addAudio: addAudioOp(deps),
    importAudio: importAudioOp(deps),
    setAudio: setAudioOp(deps),
    removeAudio: removeAudioOp(deps),
    selectAudio: selectAudioOp(deps),
    alignAudioToBeats: alignAudioToBeatsOp(deps),
  };
}
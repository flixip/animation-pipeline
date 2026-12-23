// PAINTLAB 的程序化实例通用操作面（dev only）：读契约、设属性、切事件、试播、保存/删除自定义动作。
// 所有写操作都走页面既有链（setProp / toggle / trigger / saveCustomAction），不新开旁路、不认具体素材。
import type { CustomActionDef } from '../../../contract/schema/custom-actions.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { Material } from '../../../contract/types.ts';
import { clampPropertyValue } from '../../../runtime/action-wrap.ts';
import { editablePropsOf } from '../code/paint-code-action-model.ts';
import type { PaintCodeState } from '../code/usePaintCode.ts';
import type {
  PaintLabCodeAction,
  PaintLabCodeActionInput,
  PaintLabCodeOps,
  PaintLabCodeResult,
  PaintLabCodeState,
} from '../paint-lab.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;

const fail = (error: string): PaintLabCodeResult => ({ ok: false, error });
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const roundT = (t: number): number => Math.round(t * 1000) / 1000;

function actionsOf(material: Material, proto: CodeProto | null): PaintLabCodeAction[] {
  const customIds = new Set((proto?.customActions ?? []).map((item) => item.id));
  return material.actions.map((action) => ({
    id: action.id,
    label: action.label,
    dur: action.dur,
    lockDur: action.lockDur,
    source: customIds.has(action.id) ? 'custom' : 'intrinsic',
    ...(action.params === undefined ? {} : {
      params: action.params.map((param) => ({ id: param.id, label: param.label, type: param.type, default: param.default })),
    }),
    writes: [...action.writes],
  }));
}

function nextCustomId(used: ReadonlySet<string>): string {
  let n = 1;
  while (used.has(`custom-${n}`)) n += 1;
  return `custom-${n}`;
}

function emptyState(kind: string | null): PaintLabCodeState {
  return {
    loaded: false, kind, selected: false, props: {}, state: {},
    object: { x: 0, y: 0, rot: 0, scale: 1 },
    eventModes: { click: false, drag: false, wheel: false },
    properties: {}, editableProps: [], bindings: [], actions: [], playback: null,
    notice: null, actionError: null, saving: false,
  };
}

function normalizedDef(
  input: PaintLabCodeActionInput,
  material: Material,
  currentProps: Readonly<Record<string, number>>,
  usedIds: ReadonlySet<string>,
): { ok: true; def: CustomActionDef } | { ok: false; error: string } {
  if (input === null || typeof input !== 'object') return { ok: false, error: 'saveAction 需要输入对象' };
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (label === '') return { ok: false, error: '给动作起个名字（label 不能为空）' };
  const dur = input.dur ?? 1;
  if (!Number.isFinite(dur) || !(dur > 0)) return { ok: false, error: 'dur 必须是大于 0 的有限数' };
  const props = editablePropsOf(material, null);
  if (props.length === 0) return { ok: false, error: '这个素材没有可写的连续属性，不能保存自定义动作' };
  if (!Array.isArray(input.frames) || input.frames.length === 0) return { ok: false, error: 'frames 至少要有一帧' };
  const ordered: { t: number; values: Readonly<Record<string, number>> }[] = [];
  for (let i = 0; i < input.frames.length; i += 1) {
    const frame = input.frames[i];
    if (frame === null || typeof frame !== 'object' || !Number.isFinite(frame.t)) {
      return { ok: false, error: `frames[${i}].t 必须是有限数` };
    }
    const t = roundT(frame.t);
    if (t < 0 || t > roundT(dur) + 1e-9) return { ok: false, error: `frames[${i}].t=${frame.t} 超出 0..${dur}s` };
    ordered.push({ t, values: frame.values ?? {} });
  }
  ordered.sort((a, b) => a.t - b.t);
  for (let i = 1; i < ordered.length; i += 1) {
    if (ordered[i]!.t <= ordered[i - 1]!.t) return { ok: false, error: `有两个关键帧时间相同（${ordered[i]!.t}s），请错开` };
  }
  const keysByProp = new Map<string, { t: number; v: number }[]>();
  for (const [id, spec] of props) {
    const keys: { t: number; v: number }[] = [];
    for (const frame of ordered) {
      const raw = frame.values[id] ?? currentProps[id] ?? spec.default;
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return { ok: false, error: `属性「${spec.label}」在 ${frame.t}s 的值不是有限数` };
      keys.push({ t: frame.t, v: clampPropertyValue(spec, raw) });
    }
    keysByProp.set(id, keys);
  }
  const id = typeof input.id === 'string' && input.id.trim() !== '' ? input.id.trim() : nextCustomId(usedIds);
  const tracks = props.map(([prop]) => ({ prop, keys: keysByProp.get(prop) ?? [] }));
  return {
    ok: true,
    def: {
      id, label, dur: roundT(dur), lockDur: false,
      easing: input.easing === 'inOut' ? 'inOut' : 'linear',
      tracks,
    },
  };
}

async function saveActionOf(
  code: PaintCodeState,
  material: Material,
  proto: CodeProto,
  input: PaintLabCodeActionInput,
): Promise<PaintLabCodeResult> {
  const used = new Set(material.actions.map((action) => action.id));
  const normalized = normalizedDef(input, material, code.props, used);
  if (!normalized.ok) return fail(normalized.error);
  try {
    const ok = await code.saveCustomAction(normalized.def);
    return ok ? { ok: true, id: normalized.def.id } : fail(code.actionError ?? '保存自定义动作失败');
  } catch (error) {
    return fail(errorText(error));
  }
}

async function deleteActionOf(code: PaintCodeState, proto: CodeProto, id: string): Promise<PaintLabCodeResult> {
  if (!(proto.customActions ?? []).some((item) => item.id === id)) {
    return fail(`动作「${id}」不是 proto.json 里的自定义动作（固有动作不能删除）`);
  }
  try {
    const ok = await code.deleteCustomAction(id);
    return ok ? { ok: true, id } : fail(code.actionError ?? '删除自定义动作失败');
  } catch (error) {
    return fail(errorText(error));
  }
}

function setEventOf(code: PaintCodeState, event: 'click' | 'drag' | 'wheel', on: boolean): boolean {
  if (!code.selected) return false;
  if (code.eventModes[event] === on) return true;
  if ((event === 'click' && !code.hasClickAction) || (event === 'drag' && !code.hasDrag)
    || (event === 'wheel' && !code.hasWheel)) return false;
  code.toggleEvent(event);
  return true;
}

export function codeLabOps(code: PaintCodeState, proto: CodeProto | null): PaintLabCodeOps {
  const material = code.material;
  return {
    state: (): PaintLabCodeState => {
      if (material === null || proto === null) return { ...emptyState(proto?.kind ?? null), selected: code.selected };
      return {
        loaded: true,
        kind: proto.kind,
        selected: code.selected,
        props: { ...code.props },
        state: { ...code.state },
        object: { ...code.object },
        eventModes: { ...code.eventModes },
        properties: material.properties,
        editableProps: editablePropsOf(material, null).map(([id]) => id),
        bindings: material.bindings,
        actions: actionsOf(material, proto),
        playback: code.playback === null ? null : { ...code.playback },
        notice: code.notice,
        actionError: code.actionError,
        saving: code.saving,
      };
    },
    contract: (kind) => {
      if (material === null || proto === null) return null;
      if (kind !== undefined && kind !== proto.kind) return null;
      return {
        kind: proto.kind,
        properties: material.properties,
        editableProps: editablePropsOf(material, null).map(([id]) => id),
        bindings: material.bindings,
        actions: actionsOf(material, proto),
      };
    },
    select: (on) => {
      if (material === null) return false;
      if (on) code.selectInstance();
      else code.clearSelection();
      return true;
    },
    setProps: (patch) => {
      if (material === null) return { ok: false, error: '当前没有加载程序化素材' };
      if (patch === null || typeof patch !== 'object') return { ok: false, error: 'setProps 需要 { 属性id: 数值 } 对象' };
      const current = { ...code.props };
      for (const [id, value] of Object.entries(patch)) {
        const spec = material.properties[id];
        if (spec === undefined) return { ok: false, error: `素材没有声明属性「${id}」` };
        if (!spec.writable) return { ok: false, error: `属性「${id}」是只读的，不能写入` };
        if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, error: `属性「${id}」必须是有限数` };
        const clamped = clampPropertyValue(spec, value);
        code.setProp(id, clamped);
        current[id] = clamped;
      }
      return { ok: true, props: current };
    },
    setProp: (id, value) => {
      if (material === null) return { ok: false, error: '当前没有加载程序化素材' };
      const spec = material.properties[id];
      if (spec === undefined) return { ok: false, error: `素材没有声明属性「${id}」` };
      if (!spec.writable) return { ok: false, error: `属性「${id}」是只读的，不能写入` };
      if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, error: `属性「${id}」必须是有限数` };
      const clamped = clampPropertyValue(spec, value);
      code.setProp(id, clamped);
      return { ok: true, props: { ...code.props, [id]: clamped } };
    },
    reset: () => { if (material !== null) code.resetProps(); },
    setEvent: (event, on) => (material === null ? false : setEventOf(code, event, on)),
    trigger: (actionId, params) => {
      if (material === null || !material.actions.some((action) => action.id === actionId)) return false;
      code.trigger(actionId, params);
      return true;
    },
    stop: () => { if (material !== null) code.cancelPlayback(); },
    saveAction: async (input) => (material === null || proto === null ? fail('当前没有加载程序化素材') : saveActionOf(code, material, proto, input)),
    deleteAction: async (id) => (proto === null ? fail('当前没有加载程序化素材') : deleteActionOf(code, proto, id)),
  };
}
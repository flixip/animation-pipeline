// 动作包装编辑器的纯数据模型：表单态（一个 block 内的关键帧草稿）+ reducer。
// 包装即关键帧：保存成 customActions[].tracks[].keys（局部秒）；旧 from/to 读入时折成首尾两帧。
import type { CustomActionDef, CustomActionEasing, CustomActionKey, CustomActionTrack } from '../../../contract/schema/custom-actions.ts';
import type { Material, PropertySpec } from '../../../contract/types.ts';
import { clampPropertyValue } from '../../../runtime/action-wrap.ts';

export interface KeyDraft {
  readonly id: string;
  readonly t: number;
  readonly v: string;
}
export interface TrackDraft {
  readonly on: boolean;
  readonly keys: readonly KeyDraft[];
}
export type TrackDrafts = Readonly<Record<string, TrackDraft>>;
export type PropEntry = readonly [string, PropertySpec];

export interface ActionEditorState {
  readonly label: string;
  readonly dur: number;
  readonly durText: string;
  readonly lockDur: boolean;
  readonly easing: CustomActionEasing;
  readonly drafts: TrackDrafts;
  readonly selectedProp: string | null;
  readonly selectedKeyId: string | null;
  readonly playhead: number;
  readonly previewTick: number;
  readonly error: string | null;
}

export type ActionEditorAction =
  | { type: 'label'; value: string }
  | { type: 'lock'; value: boolean }
  | { type: 'dur'; text: string }
  | { type: 'easing'; value: CustomActionEasing }
  | { type: 'toggle'; prop: string; on: boolean; spec: PropertySpec; current: number }
  | { type: 'selectProp'; prop: string }
  | { type: 'seek'; t: number }
  | { type: 'selectKey'; prop: string; keyId: string }
  | { type: 'moveKey'; prop: string; keyId: string; t: number }
  | { type: 'addKey'; prop: string; t: number; spec: PropertySpec; live: number }
  | { type: 'setKeyValue'; prop: string; keyId: string; v: string }
  | { type: 'deleteKey' }
  | { type: 'error'; message: string | null };

const EASE: Readonly<Record<CustomActionEasing, (t: number) => number>> = {
  linear: (t) => t,
  inOut: (t) => 0.5 - 0.5 * Math.cos(Math.PI * t),
};

let keySeq = 0;
const newKeyId = (): string => { keySeq += 1; return `k${keySeq}`; };
const roundT = (t: number): number => Math.round(t * 1000) / 1000;
export const formatNum = (value: number): string => String(Math.round(value * 10000) / 10000);
const parseNum = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text));
const shortLabelOf = (spec: PropertySpec): string => spec.label.replace(/[（(][^）)]*[）)]\s*$/, '').trim() || spec.label;

/** 可参与自定义包装的属性：外显、可写、连续；已有动作引用的属性即使后来改只读也保留可编辑。 */
export function editablePropsOf(material: Material, initial: CustomActionDef | null): PropEntry[] {
  const saved = new Set((initial?.tracks ?? []).map((track) => track.prop));
  return Object.entries(material.properties).filter(([id, spec]) =>
    spec.continuous && ((spec.exposed && spec.writable) || saved.has(id)),
  );
}

const legacyKeys = (def: CustomActionDef, track: CustomActionTrack, spec: PropertySpec, fallback: number): KeyDraft[] => {
  if (track.keys !== undefined) {
    return track.keys.map((key) => ({ id: newKeyId(), t: key.t, v: formatNum(key.v) }));
  }
  const from = track.from ?? spec.default ?? fallback;
  const to = track.to ?? from;
  return [
    { id: newKeyId(), t: 0, v: formatNum(from) },
    { id: newKeyId(), t: def.dur, v: formatNum(to) },
  ];
};

function initialDrafts(
  props: readonly PropEntry[],
  initial: CustomActionDef | null,
  current: Readonly<Record<string, number>>,
): TrackDrafts {
  const saved = new Map((initial?.tracks ?? []).map((track) => [track.prop, track]));
  const dur = initial?.dur ?? 1;
  const out: Record<string, TrackDraft> = {};
  for (const [id, spec] of props) {
    const now = formatNum(current[id] ?? spec.default);
    const track = saved.get(id);
    if (track !== undefined && initial !== null) {
      out[id] = { on: true, keys: legacyKeys(initial, track, spec, current[id] ?? spec.default) };
    } else {
      out[id] = {
        on: false,
        keys: [{ id: newKeyId(), t: 0, v: now }, { id: newKeyId(), t: dur, v: now }],
      };
    }
  }
  return out;
}

export function sampleDraft(keys: readonly KeyDraft[], time: number, easing: CustomActionEasing): number {
  const ease = EASE[easing];
  const sorted = keys
    .map((key) => ({ t: key.t, v: parseNum(key.v) }))
    .filter((key) => Number.isFinite(key.v))
    .sort((a, b) => a.t - b.t);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first === undefined) return Number.NaN;
  if (last === undefined || sorted.length === 1 || time <= first.t) return first.v;
  if (time >= last.t) return last.v;
  for (let i = 1; i < sorted.length; i += 1) {
    const a = sorted[i - 1];
    const b = sorted[i];
    if (a === undefined || b === undefined || time > b.t) continue;
    const p = b.t <= a.t ? 1 : (time - a.t) / (b.t - a.t);
    return a.v + (b.v - a.v) * ease(Math.min(1, Math.max(0, p)));
  }
  return last.v;
}

function rescaleKeys(keys: readonly KeyDraft[], ratio: number, dur: number): KeyDraft[] {
  let prev = -1;
  return [...keys]
    .sort((a, b) => a.t - b.t)
    .map((key) => {
      let t = Math.min(dur, Math.max(0, roundT(key.t * ratio)));
      if (t <= prev) t = Math.min(dur, roundT(prev + 0.001));
      if (t <= prev) t = prev;
      prev = t;
      return { ...key, t };
    });
}

export function initActionEditor(
  initial: CustomActionDef | null,
  material: Material,
  current: Readonly<Record<string, number>>,
): ActionEditorState {
  const props = editablePropsOf(material, initial);
  const drafts = initialDrafts(props, initial, current);
  const selectedProp = Object.entries(drafts).find(([, draft]) => draft.on)?.[0] ?? props[0]?.[0] ?? null;
  const selected = selectedProp === null ? undefined : drafts[selectedProp];
  const selectedKeyId = selected?.on === true ? selected.keys[0]?.id ?? null : null;
  const dur = initial?.dur ?? 1;
  return {
    label: initial?.label ?? '', dur, durText: formatNum(dur), lockDur: initial?.lockDur ?? false,
    easing: initial?.easing ?? 'linear', drafts, selectedProp, selectedKeyId, playhead: 0,
    previewTick: 0, error: null,
  };
}

type BuildResult = { readonly def: CustomActionDef; readonly error?: undefined } | { readonly error: string; readonly def?: undefined };

export function buildDef(state: ActionEditorState, props: readonly PropEntry[], id: string): BuildResult {
  const name = state.label.trim();
  if (name === '') return { error: '给这个包装起个名字' };
  if (!(state.dur > 0)) return { error: '时长必须是大于 0 的数' };
  const tracks: CustomActionTrack[] = [];
  for (const [prop, spec] of props) {
    const draft = state.drafts[prop];
    if (draft === undefined || !draft.on) continue;
    if (draft.keys.length === 0) return { error: `「${shortLabelOf(spec)}」至少要有一个关键帧` };
    const keys: CustomActionKey[] = [];
    for (const key of [...draft.keys].sort((a, b) => a.t - b.t)) {
      const v = parseNum(key.v);
      if (!Number.isFinite(v)) return { error: `「${shortLabelOf(spec)}」的关键帧值要填数字` };
      if (!Number.isFinite(key.t) || key.t < 0 || key.t > state.dur + 1e-9) {
        return { error: `「${shortLabelOf(spec)}」的关键帧时间要在 0 到 ${formatNum(state.dur)}s 之间` };
      }
      keys.push({ t: roundT(key.t), v: clampPropertyValue(spec, v) });
    }
    for (let i = 1; i < keys.length; i += 1) {
      const prev = keys[i - 1];
      const cur = keys[i];
      if (prev !== undefined && cur !== undefined && cur.t <= prev.t) {
        return { error: `「${shortLabelOf(spec)}」有两个关键帧时间相同（${cur.t}s），请错开` };
      }
    }
    tracks.push({ prop, keys });
  }
  if (tracks.length === 0) return { error: '至少勾选一个参与变化的属性轨道' };
  return { def: { id, label: name, dur: roundT(state.dur), lockDur: state.lockDur, easing: state.easing, tracks } };
}

function withDraft(state: ActionEditorState, prop: string, draft: TrackDraft, extra: Partial<ActionEditorState> = {}): ActionEditorState {
  return { ...state, ...extra, drafts: { ...state.drafts, [prop]: draft }, error: null, previewTick: state.previewTick + 1 };
}

function reduceToggle(state: ActionEditorState, action: Extract<ActionEditorAction, { type: 'toggle' }>): ActionEditorState {
  const draft = state.drafts[action.prop];
  if (draft === undefined) return state;
  const keys = draft.keys.length === 0
    ? [{ id: newKeyId(), t: 0, v: formatNum(action.current || action.spec.default) }]
    : draft.keys;
  const draftOn = { ...draft, on: action.on, keys };
  const extra = action.on ? { selectedProp: action.prop, selectedKeyId: keys[0]?.id ?? null } : {};
  return withDraft(state, action.prop, draftOn, extra);
}

function reduceMoveKey(state: ActionEditorState, prop: string, keyId: string, t: number): ActionEditorState {
  const draft = state.drafts[prop];
  if (draft === undefined) return state;
  const sorted = [...draft.keys].sort((a, b) => a.t - b.t);
  const index = sorted.findIndex((key) => key.id === keyId);
  if (index < 0) return state;
  const prev = sorted[index - 1];
  const next = sorted[index + 1];
  const minT = prev === undefined ? 0 : prev.t + 0.01;
  const maxT = next === undefined ? state.dur : next.t - 0.01;
  const nextT = roundT(maxT < minT ? sorted[index]?.t ?? t : Math.min(maxT, Math.max(minT, t)));
  const keys = draft.keys.map((key) => (key.id === keyId ? { ...key, t: nextT } : key));
  return withDraft(state, prop, { ...draft, keys }, { selectedProp: prop, selectedKeyId: keyId, playhead: nextT });
}

function reduceAddKey(state: ActionEditorState, prop: string, t: number, spec: PropertySpec, live: number): ActionEditorState {
  const draft = state.drafts[prop];
  if (draft === undefined) return state;
  const at = roundT(Math.min(state.dur, Math.max(0, t)));
  const existing = draft.keys.find((key) => Math.abs(key.t - at) < 0.01);
  if (existing !== undefined) {
    return { ...state, selectedProp: prop, selectedKeyId: existing.id, error: `${formatNum(at)}s 已有该属性的关键帧，直接选中它修改即可` };
  }
  const fallback = sampleDraft(draft.keys, at, state.easing);
  const value = Number.isFinite(live) ? live : Number.isFinite(fallback) ? fallback : spec.default;
  const key: KeyDraft = { id: newKeyId(), t: at, v: formatNum(clampPropertyValue(spec, value)) };
  const keys = [...draft.keys, key].sort((a, b) => a.t - b.t);
  return withDraft(state, prop, { ...draft, keys }, { selectedProp: prop, selectedKeyId: key.id, playhead: at });
}

function reduceDeleteKey(state: ActionEditorState): ActionEditorState {
  const prop = state.selectedProp;
  const draft = prop === null ? undefined : state.drafts[prop];
  if (prop === null || draft === undefined || state.selectedKeyId === null) return state;
  if (draft.keys.length <= 1) return { ...state, error: '每条轨道至少保留一个关键帧' };
  const sorted = [...draft.keys].sort((a, b) => a.t - b.t);
  const index = sorted.findIndex((key) => key.id === state.selectedKeyId);
  const rest = sorted.filter((key) => key.id !== state.selectedKeyId);
  const nextKey = rest[Math.min(index, rest.length - 1)];
  const keys = draft.keys.filter((key) => key.id !== state.selectedKeyId);
  return withDraft(state, prop, { ...draft, keys }, { selectedKeyId: nextKey?.id ?? null });
}

function reduceDur(state: ActionEditorState, text: string): ActionEditorState {
  const next = parseNum(text);
  if (!Number.isFinite(next) || !(next > 0) || next === state.dur) return { ...state, durText: text, error: null };
  const ratio = next / state.dur;
  const drafts: Record<string, TrackDraft> = {};
  for (const [prop, draft] of Object.entries(state.drafts)) {
    drafts[prop] = { ...draft, keys: rescaleKeys(draft.keys, ratio, next) };
  }
  return {
    ...state, durText: text, dur: next, drafts, playhead: Math.min(state.playhead, next),
    error: null, previewTick: state.previewTick + 1,
  };
}

export function reduceActionEditor(state: ActionEditorState, action: ActionEditorAction): ActionEditorState {
  switch (action.type) {
    case 'label': return { ...state, label: action.value, error: null };
    case 'lock': return { ...state, lockDur: action.value, error: null };
    case 'dur': return reduceDur(state, action.text);
    case 'easing': return { ...state, easing: action.value, error: null, previewTick: state.previewTick + 1 };
    case 'toggle': return reduceToggle(state, action);
    case 'selectProp': return { ...state, selectedProp: action.prop, error: null };
    case 'seek': return { ...state, playhead: Math.min(state.dur, Math.max(0, action.t)), error: null, previewTick: state.previewTick + 1 };
    case 'selectKey': {
      const key = state.drafts[action.prop]?.keys.find((item) => item.id === action.keyId);
      if (key === undefined) return state;
      return { ...state, selectedProp: action.prop, selectedKeyId: action.keyId, playhead: key.t, error: null, previewTick: state.previewTick + 1 };
    }
    case 'moveKey': return reduceMoveKey(state, action.prop, action.keyId, action.t);
    case 'addKey': return reduceAddKey(state, action.prop, action.t, action.spec, action.live);
    case 'setKeyValue': {
      const draft = state.drafts[action.prop];
      if (draft === undefined) return state;
      const keys = draft.keys.map((key) => (key.id === action.keyId ? { ...key, v: action.v } : key));
      return withDraft(state, action.prop, { ...draft, keys });
    }
    case 'deleteKey': return reduceDeleteKey(state);
    case 'error': return { ...state, error: action.message };
  }
}

export { shortLabelOf };
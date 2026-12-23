// 动作包装编辑器的纯数据模型：一个 block 内的全局关键帧草稿 + reducer。
// 与剪辑区统一帧模型一致：一帧 = 该时刻所有连续属性的完整状态快照，没有分属性轨道打帧；
// 保存成 customActions[].tracks[].keys 时把同一组帧时间铺到每条属性轨道，剪辑区可直接消费。
import type { CustomActionDef, CustomActionEasing, CustomActionKey, CustomActionTrack } from '../../../contract/schema/custom-actions.ts';
import type { Material, PropertySpec } from '../../../contract/types.ts';
import { clampPropertyValue } from '../../../runtime/action-wrap.ts';

export interface FrameDraft {
  readonly id: string;
  readonly t: number;
  readonly values: Readonly<Record<string, string>>;
}
export type PropEntry = readonly [string, PropertySpec];

export interface ActionEditorState {
  readonly label: string;
  readonly dur: number;
  readonly durText: string;
  readonly easing: CustomActionEasing;
  readonly frames: readonly FrameDraft[];
  readonly selectedFrameId: string | null;
  readonly playhead: number;
  readonly previewTick: number;
  readonly error: string | null;
}

export type ActionEditorAction =
  | { type: 'label'; value: string }
  | { type: 'dur'; text: string }
  | { type: 'easing'; value: CustomActionEasing }
  | { type: 'seek'; t: number }
  | { type: 'selectFrame'; frameId: string }
  | { type: 'moveFrame'; frameId: string; t: number }
  | { type: 'addFrame'; t: number; live: Readonly<Record<string, number>> }
  | { type: 'setFrameValue'; frameId: string; prop: string; v: string }
  | { type: 'syncLive'; values: Readonly<Record<string, number>> }
  | { type: 'deleteFrame'; frameId: string }
  | { type: 'error'; message: string | null };

const EASE: Readonly<Record<CustomActionEasing, (t: number) => number>> = {
  linear: (t) => t,
  inOut: (t) => 0.5 - 0.5 * Math.cos(Math.PI * t),
};

let frameSeq = 0;
const newFrameId = (): string => { frameSeq += 1; return `f${frameSeq}`; };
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

const liveValueOf = (id: string, spec: PropertySpec, current: Readonly<Record<string, number>>): number => {
  const value = current[id];
  return Number.isFinite(value) ? clampPropertyValue(spec, value as number) : spec.default;
};

const sortedFrames = (frames: readonly FrameDraft[]): FrameDraft[] =>
  [...frames].sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));

function frameTimesOf(def: CustomActionDef): number[] {
  const times: number[] = [];
  for (const track of def.tracks) {
    if (track.keys !== undefined) {
      for (const key of track.keys) times.push(key.t);
    } else {
      times.push(0, def.dur);
    }
  }
  times.sort((a, b) => a - b);
  const out: number[] = [];
  for (const t of times) {
    const last = out[out.length - 1];
    if (last === undefined || Math.abs(t - last) > 1e-6) out.push(t);
  }
  return out.length === 0 ? [0] : out;
}

function valuesAt(
  def: CustomActionDef,
  t: number,
  props: readonly PropEntry[],
  current: Readonly<Record<string, number>>,
): Record<string, string> {
  const ease = EASE[def.easing];
  const tracks = new Map(def.tracks.map((track) => [track.prop, track]));
  const out: Record<string, string> = {};
  for (const [id, spec] of props) {
    const track = tracks.get(id);
    let value = liveValueOf(id, spec, current);
    if (track?.keys !== undefined) {
      value = sampleKeys(track.keys.map((key) => ({ t: key.t, v: key.v })), t, ease);
    } else if (track !== undefined) {
      const from = track.from ?? spec.default ?? value;
      const to = track.to ?? from;
      const p = def.dur > 0 ? Math.min(1, Math.max(0, t / def.dur)) : 0;
      value = from + (to - from) * ease(p);
    }
    out[id] = formatNum(clampPropertyValue(spec, value));
  }
  return out;
}

export function sampleFrames(
  frames: readonly FrameDraft[],
  prop: string,
  time: number,
  easing: CustomActionEasing,
): number {
  const sorted = sortedFrames(frames)
    .map((frame) => ({ t: frame.t, v: parseNum(frame.values[prop] ?? '') }))
    .filter((item) => Number.isFinite(item.v));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first === undefined) return Number.NaN;
  if (last === undefined || sorted.length === 1 || time <= first.t) return first.v;
  if (time >= last.t) return last.v;
  const ease = EASE[easing];
  for (let i = 1; i < sorted.length; i += 1) {
    const a = sorted[i - 1];
    const b = sorted[i];
    if (a === undefined || b === undefined || time > b.t) continue;
    const p = b.t <= a.t ? 1 : (time - a.t) / (b.t - a.t);
    return a.v + (b.v - a.v) * ease(Math.min(1, Math.max(0, p)));
  }
  return last.v;
}

function sampleKeys(keys: readonly { readonly t: number; readonly v: number }[], time: number, ease: (t: number) => number): number {
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (first === undefined) return Number.NaN;
  if (last === undefined || keys.length === 1 || time <= first.t) return first.v;
  if (time >= last.t) return last.v;
  for (let i = 1; i < keys.length; i += 1) {
    const a = keys[i - 1];
    const b = keys[i];
    if (a === undefined || b === undefined || time > b.t) continue;
    const p = b.t <= a.t ? 1 : (time - a.t) / (b.t - a.t);
    return a.v + (b.v - a.v) * ease(Math.min(1, Math.max(0, p)));
  }
  return last.v;
}

export function initActionEditor(
  initial: CustomActionDef | null,
  material: Material,
  current: Readonly<Record<string, number>>,
): ActionEditorState {
  const props = editablePropsOf(material, initial);
  const dur = initial?.dur ?? 1;
  const frames: FrameDraft[] = initial === null
    ? [{
      id: newFrameId(),
      t: 0,
      values: Object.fromEntries(props.map(([id, spec]) => [id, formatNum(liveValueOf(id, spec, current))])),
    }]
    : frameTimesOf(initial).map((t) => ({ id: newFrameId(), t, values: valuesAt(initial, t, props, current) }));
  return {
    label: initial?.label ?? '', dur, durText: formatNum(dur),
    easing: initial?.easing ?? 'linear', frames, selectedFrameId: frames[0]?.id ?? null,
    playhead: frames[0]?.t ?? 0, previewTick: 1, error: null,
  };
}

type BuildResult = { readonly def: CustomActionDef; readonly error?: undefined } | { readonly error: string; readonly def?: undefined };

export function buildDef(state: ActionEditorState, props: readonly PropEntry[], id: string): BuildResult {
  const name = state.label.trim();
  if (name === '') return { error: '给这个包装起个名字' };
  if (!(state.dur > 0)) return { error: '时长必须是大于 0 的数' };
  if (props.length === 0) return { error: '没有可写的连续属性' };
  const frames = sortedFrames(state.frames);
  if (frames.length === 0) return { error: '至少要有一个关键帧' };
  const keysByProp = new Map<string, CustomActionKey[]>(props.map(([prop]) => [prop, []]));
  let prevT = -1;
  for (const frame of frames) {
    if (!Number.isFinite(frame.t) || frame.t < 0 || frame.t > state.dur + 1e-9) {
      return { error: `关键帧时间要在 0 到 ${formatNum(state.dur)}s 之间` };
    }
    if (frame.t <= prevT) return { error: `有两个关键帧时间相同（${formatNum(frame.t)}s），请错开` };
    prevT = frame.t;
    for (const [prop, spec] of props) {
      const v = parseNum(frame.values[prop] ?? '');
      if (!Number.isFinite(v)) return { error: `「${shortLabelOf(spec)}」的 ${formatNum(frame.t)}s 帧值要填数字` };
      keysByProp.get(prop)?.push({ t: roundT(frame.t), v: clampPropertyValue(spec, v) });
    }
  }
  const tracks: CustomActionTrack[] = props.map(([prop]) => ({ prop, keys: keysByProp.get(prop) ?? [] }));
  return { def: { id, label: name, dur: roundT(state.dur), lockDur: false, easing: state.easing, tracks } };
}

function withFrames(state: ActionEditorState, frames: readonly FrameDraft[], extra: Partial<ActionEditorState> = {}): ActionEditorState {
  return { ...state, ...extra, frames: sortedFrames(frames), error: null, previewTick: state.previewTick + 1 };
}

function reduceMoveFrame(state: ActionEditorState, frameId: string, t: number): ActionEditorState {
  const frames = sortedFrames(state.frames);
  const index = frames.findIndex((frame) => frame.id === frameId);
  if (index < 0) return state;
  const prev = frames[index - 1];
  const next = frames[index + 1];
  const minT = prev === undefined ? 0 : prev.t + 0.01;
  const maxT = next === undefined ? state.dur : next.t - 0.01;
  const nextT = roundT(maxT < minT ? frames[index]?.t ?? t : Math.min(maxT, Math.max(minT, t)));
  const updated = frames.map((frame) => (frame.id === frameId ? { ...frame, t: nextT } : frame));
  return withFrames(state, updated, { selectedFrameId: frameId, playhead: nextT });
}

function reduceAddFrame(state: ActionEditorState, t: number, live: Readonly<Record<string, number>>): ActionEditorState {
  const at = roundT(Math.min(state.dur, Math.max(0, t)));
  const existing = state.frames.find((frame) => Math.abs(frame.t - at) < 0.01);
  if (existing !== undefined) {
    return { ...state, selectedFrameId: existing.id, playhead: existing.t, error: `${formatNum(at)}s 已有帧，选它后在属性面板改即可` };
  }
  const propIds = Object.keys(state.frames[0]?.values ?? {});
  if (propIds.length === 0) return { ...state, error: '没有可写的连续属性' };
  const values: Record<string, string> = {};
  for (const prop of propIds) {
    const liveValue = live[prop];
    const fallback = sampleFrames(state.frames, prop, at, state.easing);
    const value = Number.isFinite(liveValue) ? (liveValue as number) : fallback;
    values[prop] = formatNum(Number.isFinite(value) ? value : 0);
  }
  const frame: FrameDraft = { id: newFrameId(), t: at, values };
  return withFrames(state, [...state.frames, frame], { selectedFrameId: frame.id, playhead: at });
}

function reduceDeleteFrame(state: ActionEditorState): ActionEditorState {
  const id = state.selectedFrameId;
  if (id === null) return state;
  const frames = sortedFrames(state.frames);
  if (frames.length <= 1) return { ...state, error: '至少要保留一个关键帧' };
  const index = frames.findIndex((frame) => frame.id === id);
  if (index < 0) return state;
  const rest = frames.filter((frame) => frame.id !== id);
  const nextFrame = rest[Math.min(index, rest.length - 1)];
  return withFrames(state, rest, {
    selectedFrameId: nextFrame?.id ?? null,
    playhead: nextFrame?.t ?? state.playhead,
  });
}

function reduceDur(state: ActionEditorState, text: string): ActionEditorState {
  const next = parseNum(text);
  if (!Number.isFinite(next) || !(next > 0) || next === state.dur) return { ...state, durText: text, error: null };
  const ratio = next / state.dur;
  let prev = -1;
  const frames = sortedFrames(state.frames).map((frame) => {
    let t = Math.min(next, Math.max(0, roundT(frame.t * ratio)));
    if (t <= prev) t = Math.min(next, roundT(prev + 0.001));
    if (t <= prev) t = prev;
    prev = t;
    return { ...frame, t };
  });
  return withFrames(state, frames, { durText: text, dur: next, playhead: Math.min(state.playhead, next) });
}

function reduceSyncLive(state: ActionEditorState, values: Readonly<Record<string, number>>): ActionEditorState {
  const frame = state.frames.find((item) => item.id === state.selectedFrameId);
  if (frame === undefined || Math.abs(frame.t - state.playhead) > 1e-6) return state;
  const next: Record<string, string> = { ...frame.values };
  let changed = false;
  for (const prop of Object.keys(next)) {
    const value = values[prop];
    if (value === undefined || !Number.isFinite(value)) continue;
    const text = formatNum(value);
    if (next[prop] === text) continue;
    next[prop] = text;
    changed = true;
  }
  if (!changed) return state;
  const frames = state.frames.map((item) => (item.id === frame.id ? { ...item, values: next } : item));
  return { ...state, frames, error: null };
}

export function reduceActionEditor(state: ActionEditorState, action: ActionEditorAction): ActionEditorState {
  switch (action.type) {
    case 'label': return { ...state, label: action.value, error: null };
    case 'dur': return reduceDur(state, action.text);
    case 'easing': return { ...state, easing: action.value, error: null, previewTick: state.previewTick + 1 };
    case 'seek': return { ...state, playhead: Math.min(state.dur, Math.max(0, action.t)), error: null, previewTick: state.previewTick + 1 };
    case 'selectFrame': {
      const frame = state.frames.find((item) => item.id === action.frameId);
      if (frame === undefined) return state;
      return { ...state, selectedFrameId: frame.id, playhead: frame.t, error: null, previewTick: state.previewTick + 1 };
    }
    case 'moveFrame': return reduceMoveFrame(state, action.frameId, action.t);
    case 'addFrame': return reduceAddFrame(state, action.t, action.live);
    case 'setFrameValue': {
      const frames = state.frames.map((frame) =>
        frame.id === action.frameId ? { ...frame, values: { ...frame.values, [action.prop]: action.v } } : frame,
      );
      return withFrames(state, frames);
    }
    case 'syncLive': return reduceSyncLive(state, action.values);
    case 'deleteFrame': return reduceDeleteFrame(state);
    case 'error': return { ...state, error: action.message };
  }
}

export { shortLabelOf };
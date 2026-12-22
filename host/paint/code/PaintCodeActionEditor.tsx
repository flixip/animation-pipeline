// 绘画区自定义动作包装的内联编辑器：名称 + 时长 + 锁时长 + 曲线 + 每个连续属性的 from/to。
// 首版只做固定 from → to；from 默认预填当前预览值，保存写回 proto.json 的 customActions。
import { useState } from 'react';
import type { CustomActionDef, CustomActionEasing, CustomActionTrack } from '../../../contract/schema/custom-actions.ts';
import type { Material, PropertySpec } from '../../../contract/types.ts';
import { clampPropertyValue } from '../../../runtime/action-wrap.ts';
import { Field } from '../../components/ui/Field.tsx';
import type { PaintCodeState } from './usePaintCode.ts';

interface TrackDraft {
  readonly on: boolean;
  readonly from: string;
  readonly to: string;
}

type TrackDrafts = Readonly<Record<string, TrackDraft>>;
type PropEntry = readonly [string, PropertySpec];

const formatNum = (value: number): string => String(Math.round(value * 10000) / 10000);
const parseNum = (text: string): number => (text.trim() === '' ? Number.NaN : Number(text));

/** 可参与自定义包装的属性：外显、可写、连续；已有动作引用的属性即使后来改只读也保留可编辑。 */
function editablePropsOf(material: Material, initial: CustomActionDef | null): PropEntry[] {
  const saved = new Set((initial?.tracks ?? []).map((track) => track.prop));
  return Object.entries(material.properties).filter(([id, spec]) =>
    spec.continuous && ((spec.exposed && spec.writable) || saved.has(id)),
  );
}

function initialDrafts(
  props: readonly PropEntry[],
  initial: CustomActionDef | null,
  current: Readonly<Record<string, number>>,
): TrackDrafts {
  const saved = new Map((initial?.tracks ?? []).map((track) => [track.prop, track]));
  const out: Record<string, TrackDraft> = {};
  for (const [id, spec] of props) {
    const track = saved.get(id);
    const now = formatNum(current[id] ?? spec.default);
    out[id] = track === undefined
      ? { on: false, from: now, to: now }
      : { on: true, from: formatNum(track.from), to: formatNum(track.to) };
  }
  return out;
}

type BuildResult = { readonly def: CustomActionDef; readonly error?: undefined } | { readonly error: string; readonly def?: undefined };

function buildDef(
  id: string,
  label: string,
  durText: string,
  lockDur: boolean,
  easing: CustomActionEasing,
  props: readonly PropEntry[],
  drafts: TrackDrafts,
): BuildResult {
  const name = label.trim();
  if (name === '') return { error: '给这个包装起个名字' };
  const dur = parseNum(durText);
  if (!Number.isFinite(dur) || !(dur > 0)) return { error: '时长必须是大于 0 的数' };
  const tracks: CustomActionTrack[] = [];
  for (const [prop, spec] of props) {
    const draft = drafts[prop];
    if (draft === undefined || !draft.on) continue;
    const from = parseNum(draft.from);
    const to = parseNum(draft.to);
    if (!Number.isFinite(from) || !Number.isFinite(to)) {
      return { error: `「${spec.label}」的 from / to 要填数字` };
    }
    tracks.push({ prop, from: clampPropertyValue(spec, from), to: clampPropertyValue(spec, to) });
  }
  if (tracks.length === 0) return { error: '至少勾选一个参与变化的属性' };
  return { def: { id, label: name, dur: Math.round(dur * 1000) / 1000, lockDur, easing, tracks } };
}

interface MetaFieldsProps {
  readonly label: string;
  readonly durText: string;
  readonly lockDur: boolean;
  readonly easing: CustomActionEasing;
  readonly onLabel: (value: string) => void;
  readonly onDur: (value: string) => void;
  readonly onLock: (value: boolean) => void;
  readonly onEasing: (value: CustomActionEasing) => void;
}

function MetaFields({ label, durText, lockDur, easing, onLabel, onDur, onLock, onEasing }: MetaFieldsProps) {
  return (
    <>
      <Field label="名称">
        <input type="text" data-testid="code-editor-label" value={label} placeholder="例如：摆头" onChange={(event) => onLabel(event.target.value)} />
      </Field>
      <Field label="时长">
        <input
          type="number"
          data-testid="code-editor-dur"
          min={0.1}
          step={0.1}
          value={durText}
          disabled={lockDur}
          onChange={(event) => onDur(event.target.value)}
        />
        <span className="code-editor-unit">s</span>
      </Field>
      <Field label="锁时长">
        <input type="checkbox" data-testid="code-editor-lock" checked={lockDur} onChange={(event) => onLock(event.target.checked)} />
        <span className="code-editor-hint">{lockDur ? '剪辑区不能改时长' : '剪辑区可拉伸时长'}</span>
      </Field>
      <Field label="曲线">
        <select data-testid="code-editor-easing" value={easing} onChange={(event) => onEasing(event.target.value as CustomActionEasing)}>
          <option value="linear">线性</option>
          <option value="inOut">平滑（缓入缓出）</option>
        </select>
      </Field>
    </>
  );
}

interface TrackRowProps {
  readonly prop: string;
  readonly spec: PropertySpec;
  readonly draft: TrackDraft;
  readonly onChange: (patch: Partial<TrackDraft>) => void;
}

function TrackRow({ prop, spec, draft, onChange }: TrackRowProps) {
  const tip = spec.unit === undefined ? spec.label : `${spec.label}（${spec.unit}）`;
  // 标签自带单位时（如「偏航（°）」）窄栏里只显示名字，完整文案留给 tooltip。
  const shortLabel = spec.label.replace(/[（(][^）)]*[）)]\s*$/, '').trim() || spec.label;
  return (
    <div className="code-track-row" data-testid={`code-track-${prop}`}>
      <label className="code-track-check" title={tip}>
        <input
          type="checkbox"
          data-testid={`code-track-on-${prop}`}
          checked={draft.on}
          onChange={(event) => onChange({ on: event.target.checked })}
        />
        <span>{shortLabel}</span>
      </label>
      <input
        type="number"
        data-testid={`code-track-from-${prop}`}
        aria-label={`${spec.label} 起始值`}
        placeholder="from"
        value={draft.from}
        disabled={!draft.on}
        onChange={(event) => onChange({ from: event.target.value })}
      />
      <span className="code-track-arrow">→</span>
      <input
        type="number"
        data-testid={`code-track-to-${prop}`}
        aria-label={`${spec.label} 目标值`}
        placeholder="to"
        value={draft.to}
        disabled={!draft.on}
        onChange={(event) => onChange({ to: event.target.value })}
      />
    </div>
  );
}

interface TrackListProps {
  readonly props: readonly PropEntry[];
  readonly drafts: TrackDrafts;
  readonly onPatch: (prop: string, patch: Partial<TrackDraft>) => void;
}

function TrackList({ props, drafts, onPatch }: TrackListProps) {
  return (
    <div className="code-editor-props">
      <div className="code-editor-sub">变化属性（from → to）</div>
      {props.length === 0 ? <p className="note">没有可写的连续属性。</p> : null}
      {props.map(([prop, spec]) => (
        <TrackRow
          key={prop}
          prop={prop}
          spec={spec}
          draft={drafts[prop] ?? { on: false, from: '', to: '' }}
          onChange={(next) => onPatch(prop, next)}
        />
      ))}
    </div>
  );
}

export interface PaintCodeActionEditorProps {
  readonly id: string;
  readonly initial: CustomActionDef | null;
  readonly material: Material;
  readonly code: PaintCodeState;
  readonly onDone: () => void;
}

export function PaintCodeActionEditor({ id, initial, material, code, onDone }: PaintCodeActionEditorProps) {
  const props = editablePropsOf(material, initial);
  const [label, setLabel] = useState(initial?.label ?? '');
  const [durText, setDurText] = useState(formatNum(initial?.dur ?? 1));
  const [lockDur, setLockDur] = useState(initial?.lockDur ?? false);
  const [easing, setEasing] = useState<CustomActionEasing>(initial?.easing ?? 'linear');
  const [drafts, setDrafts] = useState<TrackDrafts>(() => initialDrafts(props, initial, code.props));
  const [error, setError] = useState<string | null>(null);

  const change = <T,>(setter: (value: T) => void) => (value: T): void => {
    setError(null);
    setter(value);
  };

  const patch = (prop: string, next: Partial<TrackDraft>): void => {
    setError(null);
    setDrafts((prev) => {
      const base = prev[prop] ?? { on: false, from: '', to: '' };
      return { ...prev, [prop]: { ...base, ...next } };
    });
  };

  const submit = async (): Promise<void> => {
    setError(null);
    const built = buildDef(id, label, durText, lockDur, easing, props, drafts);
    if (built.error !== undefined) {
      setError(built.error);
      return;
    }
    if (await code.saveCustomAction(built.def)) onDone();
  };

  return (
    <div className="code-editor" data-testid="code-action-editor">
      <div className="code-editor-title">
        <span>{initial === null ? '新建包装' : '编辑包装'}</span>
        <span className="muted">{id}</span>
      </div>
      <MetaFields
        label={label}
        durText={durText}
        lockDur={lockDur}
        easing={easing}
        onLabel={change(setLabel)}
        onDur={change(setDurText)}
        onLock={change(setLockDur)}
        onEasing={change(setEasing)}
      />
      <TrackList props={props} drafts={drafts} onPatch={patch} />
      {error === null ? null : <p className="note bad" data-testid="code-editor-error">{error}</p>}
      <div className="btns">
        <button type="button" data-testid="code-editor-save" disabled={code.saving} onClick={() => void submit()}>
          {code.saving ? '保存中…' : '保存包装'}
        </button>
        <button type="button" data-testid="code-editor-cancel" disabled={code.saving} onClick={onDone}>
          取消
        </button>
      </div>
    </div>
  );
}
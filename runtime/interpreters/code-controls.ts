// 程序化实例的控制面校验：连续属性、事件绑定、连续动作包装。
// 加载期一次校验完，运行时（烘焙 / 拖拽 / 面板）不再判断声明形状。
import type {
  ActionWrap,
  DragPropBinding,
  PropertyBinding,
  PropertyDefs,
  PropertySpec,
} from '../../contract/types.ts';
import type { CustomActionDef, CustomActionEasing } from '../../contract/schema/custom-actions.ts';
import { lerp } from '../time.ts';

const PROPERTY_KEYS = new Set([
  'label',
  'group',
  'type',
  'continuous',
  'default',
  'min',
  'max',
  'step',
  'unit',
  'exposed',
  'writable',
]);
const BINDING_KEYS = new Set(['event', 'target', 'props', 'action']);
const DRAG_PROP_KEYS = new Set(['scale', 'axis', 'min', 'max']);
const ACTION_KEYS = new Set(['id', 'label', 'dur', 'lockDur', 'writes', 'expr']);
const UNITS = new Set(['px', 'deg', '%', 's']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const finiteOf = (value: unknown, at: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${at} 必须是有限数`);
  return value;
};

const boolOf = (value: unknown, fallback: boolean, at: string): boolean => {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new Error(`${at} 必须是布尔`);
  return value;
};

const extraKeysOf = (value: Record<string, unknown>, allowed: ReadonlySet<string>, at: string): string[] =>
  Object.keys(value).filter((key) => !allowed.has(key));

function propertyOf(id: string, raw: unknown, at: string): PropertySpec {
  if (typeof id !== 'string' || id.trim() === '') throw new Error(`${at} 的属性 id 不能为空`);
  if (!isRecord(raw)) throw new Error(`${at} 必须是属性声明对象`);
  const extra = extraKeysOf(raw, PROPERTY_KEYS, at);
  if (extra.length > 0) throw new Error(`${at} 多出 ${extra.join(' / ')}：属性只许 ${[...PROPERTY_KEYS].join(' · ')}`);
  if (raw.type !== undefined && raw.type !== 'number') {
    throw new Error(`${at} 的 type=${String(raw.type)} 暂不支持：试点只收 number`);
  }
  const label = typeof raw.label === 'string' && raw.label.trim() !== '' ? raw.label : id;
  if (raw.default === undefined) throw new Error(`${at} 缺 default：连续属性必须有默认值`);
  const fallback = finiteOf(raw.default, `${at}.default`);
  const min = raw.min === undefined ? undefined : finiteOf(raw.min, `${at}.min`);
  const max = raw.max === undefined ? undefined : finiteOf(raw.max, `${at}.max`);
  if (min !== undefined && max !== undefined && min > max) throw new Error(`${at} 的 min 不能大于 max`);
  if ((min !== undefined && fallback < min) || (max !== undefined && fallback > max)) {
    throw new Error(`${at} 的 default=${fallback} 超出范围 [${min ?? '-∞'}, ${max ?? '+∞'}]`);
  }
  const step = raw.step === undefined ? undefined : finiteOf(raw.step, `${at}.step`);
  if (step !== undefined && !(step > 0)) throw new Error(`${at} 的 step 必须大于 0`);
  if (raw.unit !== undefined && !UNITS.has(String(raw.unit))) {
    throw new Error(`${at} 的 unit=${String(raw.unit)} 不认识：可用 ${[...UNITS].join(' / ')}`);
  }
  if (raw.group !== undefined && typeof raw.group !== 'string') throw new Error(`${at} 的 group 必须是字符串`);
  return {
    id,
    label,
    ...(raw.group === undefined ? {} : { group: raw.group as string }),
    type: 'number',
    continuous: boolOf(raw.continuous, true, `${at}.continuous`),
    default: fallback,
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
    ...(step === undefined ? {} : { step }),
    ...(raw.unit === undefined ? {} : { unit: raw.unit as string }),
    exposed: boolOf(raw.exposed, true, `${at}.exposed`),
    writable: boolOf(raw.writable, true, `${at}.writable`),
  };
}

/** `properties`：id → 连续数值属性；缺省视为空表。 */
export function assertCodeProperties(raw: unknown, where: string): PropertyDefs {
  if (raw === undefined) return {};
  if (!isRecord(raw)) throw new Error(`${where} 的 properties 必须是 { id: PropertySpec } 对象`);
  const out: Record<string, PropertySpec> = {};
  for (const [id, value] of Object.entries(raw)) {
    out[id] = propertyOf(id, value, `${where} 的 properties.${id}`);
  }
  return out;
}

function dragPropsOf(raw: unknown, properties: PropertyDefs, at: string): Record<string, DragPropBinding> {
  if (!isRecord(raw) || Object.keys(raw).length === 0) {
    throw new Error(`${at} 的 drag 绑定必须有非空 props 映射`);
  }
  const out: Record<string, DragPropBinding> = {};
  for (const [propId, rawBinding] of Object.entries(raw)) {
    const pAt = `${at}.props.${propId}`;
    const prop = properties[propId];
    if (prop === undefined) throw new Error(`${pAt} 引用了未声明的属性 "${propId}"`);
    if (!prop.continuous) throw new Error(`${pAt} 绑定了离散属性 "${propId}"：拖拽只写连续属性`);
    if (!prop.writable) throw new Error(`${pAt} 绑定了只读属性 "${propId}"`);
    if (!isRecord(rawBinding)) throw new Error(`${pAt} 必须是 { scale, min?, max? }`);
    const extra = extraKeysOf(rawBinding, DRAG_PROP_KEYS, pAt);
    if (extra.length > 0) throw new Error(`${pAt} 多出 ${extra.join(' / ')}：只许 scale · axis · min · max`);
    const scale = finiteOf(rawBinding.scale, `${pAt}.scale`);
    if (scale === 0) throw new Error(`${pAt}.scale 不能为 0`);
    const axis = rawBinding.axis ?? 'x';
    if (axis !== 'x' && axis !== 'y') throw new Error(`${pAt}.axis=${String(axis)} 不认识：可用 x / y`);
    const min = rawBinding.min === undefined ? undefined : finiteOf(rawBinding.min, `${pAt}.min`);
    const max = rawBinding.max === undefined ? undefined : finiteOf(rawBinding.max, `${pAt}.max`);
    if (min !== undefined && max !== undefined && min > max) throw new Error(`${pAt} 的 min 不能大于 max`);
    out[propId] = {
      scale,
      axis,
      ...(min === undefined ? {} : { min }),
      ...(max === undefined ? {} : { max }),
    };
  }
  return out;
}

/** `bindings`：只允许 drag / click，目标试点只收 self；输入事件是交互的唯一来源。 */
export function assertCodeBindings(raw: unknown, where: string, properties: PropertyDefs): readonly PropertyBinding[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error(`${where} 的 bindings 必须是数组`);
  return raw.map((item: unknown, index: number) => {
    const at = `${where} 的 bindings[${index}]`;
    if (!isRecord(item)) throw new Error(`${at} 必须是绑定对象`);
    const extra = extraKeysOf(item, BINDING_KEYS, at);
    if (extra.length > 0) throw new Error(`${at} 多出 ${extra.join(' / ')}：绑定只许 event · target · props · action`);
    const target = item.target ?? 'self';
    if (target !== 'self') throw new Error(`${at} 的 target=${String(target)} 不认识：试点只支持 self`);
    if (item.event === 'drag') {
      if (item.action !== undefined) throw new Error(`${at} 是 drag 绑定，不能同时写 action`);
      return { event: 'drag', target: 'self', props: dragPropsOf(item.props, properties, at) };
    }
    if (item.event === 'click') {
      if (item.props !== undefined) throw new Error(`${at} 是 click 绑定，不能写 props`);
      if (typeof item.action !== 'string' || item.action.trim() === '') {
        throw new Error(`${at} 是 click 绑定，必须写明要触发的 action id`);
      }
      return { event: 'click', target: 'self', action: item.action };
    }
    throw new Error(`${at} 的 event=${String(item.event)} 不认识：可用 drag / click`);
  });
}

function actionOf(raw: unknown, properties: PropertyDefs, ids: Set<string>, at: string): ActionWrap {
  if (!isRecord(raw)) throw new Error(`${at} 必须是动作包装对象`);
  const extra = extraKeysOf(raw, ACTION_KEYS, at);
  if (extra.length > 0) throw new Error(`${at} 多出 ${extra.join(' / ')}：动作包装只许 id · label · dur · lockDur · writes · expr`);
  if (typeof raw.id !== 'string' || raw.id.trim() === '') throw new Error(`${at} 缺 id`);
  if (ids.has(raw.id)) throw new Error(`${at} 与前面的动作重名："${raw.id}"`);
  ids.add(raw.id);
  const label = typeof raw.label === 'string' && raw.label.trim() !== '' ? raw.label : raw.id;
  const dur = finiteOf(raw.dur, `${at}.dur`);
  if (!(dur > 0)) throw new Error(`${at}.dur 必须大于 0`);
  if (typeof raw.expr !== 'function') throw new Error(`${at}.expr 必须是 (t, base) => ({ ... }) 函数`);
  if (!Array.isArray(raw.writes) || raw.writes.length === 0) {
    throw new Error(`${at}.writes 必须是非空属性 id 数组`);
  }
  const writes: string[] = [];
  for (const value of raw.writes as unknown[]) {
    if (typeof value !== 'string' || value.trim() === '') throw new Error(`${at}.writes 里有空属性 id`);
    if (writes.includes(value)) throw new Error(`${at}.writes 重复写了 "${value}"`);
    const prop = properties[value];
    if (prop === undefined) throw new Error(`${at}.writes 引用了未声明的属性 "${value}"`);
    if (!prop.continuous) throw new Error(`${at}.writes 写了离散属性 "${value}"：动作包装只输出连续属性`);
    writes.push(value);
  }
  return {
    id: raw.id,
    label,
    dur,
    lockDur: boolOf(raw.lockDur, false, `${at}.lockDur`),
    writes,
    expr: raw.expr as ActionWrap['expr'],
  };
}

/** `actions`：固有连续动作包装；每条声明写入的连续属性，平台负责烘焙成关键帧。 */
export function assertCodeActions(raw: unknown, where: string, properties: PropertyDefs): readonly ActionWrap[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error(`${where} 的 actions 必须是数组（连续动作包装）`);
  const ids = new Set<string>();
  return raw.map((item: unknown, index: number) => actionOf(item, properties, ids, `${where} 的 actions[${index}]`));
}

const EASINGS: Record<CustomActionEasing, (t: number) => number> = {
  linear: (t) => t,
  inOut: (t) => 0.5 - 0.5 * Math.cos(Math.PI * t),
};

/**
 * `proto.json` 的 customActions → 与固有动作同形的 ActionWrap。
 * 固定 from → to（arch-7 7.3 的 mix(from,to,ease(t))）；校验属性连续与 id 不冲突。
 */
export function assertCustomActions(
  raw: readonly CustomActionDef[] | undefined,
  where: string,
  properties: PropertyDefs,
  intrinsic: readonly ActionWrap[],
): readonly ActionWrap[] {
  if (raw === undefined || raw.length === 0) return [];
  const ids = new Set(intrinsic.map((action) => action.id));
  return raw.map((def, index) => {
    const at = `${where} 的 customActions[${index}]`;
    if (ids.has(def.id)) throw new Error(`${at} 与前面的动作重名："${def.id}"`);
    ids.add(def.id);
    const writes: string[] = [];
    for (const track of def.tracks) {
      const prop = properties[track.prop];
      if (prop === undefined) throw new Error(`${at} 引用了未声明的属性 "${track.prop}"`);
      if (!prop.continuous) throw new Error(`${at} 写了离散属性 "${track.prop}"：动作包装只输出连续属性`);
      if (writes.includes(track.prop)) throw new Error(`${at} 重复写了属性 "${track.prop}"`);
      writes.push(track.prop);
    }
    const ease = EASINGS[def.easing];
    const tracks = def.tracks.map((track) => ({ prop: track.prop, from: track.from, to: track.to }));
    return {
      id: def.id,
      label: def.label,
      dur: def.dur,
      lockDur: def.lockDur,
      writes,
      expr: (t) => {
        const out: Record<string, number> = {};
        for (const track of tracks) out[track.prop] = lerp(track.from, track.to, ease(t));
        return out;
      },
    };
  });
}
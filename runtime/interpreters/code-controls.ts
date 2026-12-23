// 程序化实例的控制面校验：连续属性、事件绑定、连续动作包装。
// 加载期一次校验完，运行时（烘焙 / 拖拽 / 面板）不再判断声明形状。
import type {
  ActionParamOption,
  ActionParamSpec,
  ActionWrap,
  DragPropBinding,
  PropertyBinding,
  PropertyDefs,
  PropertySpec,
} from '../../contract/types.ts';
import type { CustomActionDef, CustomActionEasing, CustomActionKey, CustomActionTrack } from '../../contract/schema/custom-actions.ts';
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
const BINDING_KEYS = new Set(['event', 'target', 'props', 'action', 'apply', 'resolve']);
const DRAG_PROP_KEYS = new Set(['scale', 'axis', 'min', 'max']);
const ACTION_KEYS = new Set(['id', 'label', 'dur', 'lockDur', 'params', 'writes', 'expr']);
const PARAM_KEYS = new Set(['id', 'label', 'type', 'default', 'min', 'max', 'step', 'options']);
const OPTION_KEYS = new Set(['value', 'label']);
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

function optionsOf(raw: unknown, at: string): ActionParamOption[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error(`${at}.options 必须是非空选项数组`);
  const seen = new Set<string>();
  const out: ActionParamOption[] = [];
  for (const [index, item] of raw.entries()) {
    const oAt = `${at}.options[${index}]`;
    if (!isRecord(item)) throw new Error(`${oAt} 必须是 { value, label }`);
    const extra = extraKeysOf(item, OPTION_KEYS, oAt);
    if (extra.length > 0) throw new Error(`${oAt} 多出 ${extra.join(' / ')}`);
    if (typeof item.value !== 'string') throw new Error(`${oAt}.value 必须是字符串`);
    if (seen.has(item.value)) throw new Error(`${oAt}.value 重复："${item.value}"`);
    seen.add(item.value);
    const label = typeof item.label === 'string' && item.label.trim() !== '' ? item.label : item.value;
    out.push({ value: item.value, label });
  }
  return out;
}

function paramOf(raw: unknown, index: number, ids: Set<string>, at: string): ActionParamSpec {
  if (!isRecord(raw)) throw new Error(`${at}[${index}] 必须是参数声明对象`);
  const pAt = `${at}[${index}]`;
  const extra = extraKeysOf(raw, PARAM_KEYS, pAt);
  if (extra.length > 0) throw new Error(`${pAt} 多出 ${extra.join(' / ')}`);
  if (typeof raw.id !== 'string' || raw.id.trim() === '') throw new Error(`${pAt} 缺 id`);
  if (ids.has(raw.id)) throw new Error(`${pAt} 与前面的参数重名："${raw.id}"`);
  ids.add(raw.id);
  if (raw.type !== 'choice' && raw.type !== 'number' && raw.type !== 'text') {
    throw new Error(`${pAt}.type=${String(raw.type)} 不认识：可用 choice / number / text`);
  }
  const label = typeof raw.label === 'string' && raw.label.trim() !== '' ? raw.label : raw.id;
  if (raw.type === 'choice') {
    if (raw.min !== undefined || raw.max !== undefined || raw.step !== undefined) {
      throw new Error(`${pAt} 是 choice，不能写 min / max / step`);
    }
    const options = optionsOf(raw.options, pAt);
    if (typeof raw.default !== 'string' || !options.some((option) => option.value === raw.default)) {
      throw new Error(`${pAt}.default 必须是 options 里的 value`);
    }
    return { id: raw.id, label, type: 'choice', default: raw.default, options };
  }
  if (raw.options !== undefined) throw new Error(`${pAt} 是 ${raw.type}，不能写 options`);
  if (raw.type === 'number') {
    const fallback = finiteOf(raw.default, `${pAt}.default`);
    const min = raw.min === undefined ? undefined : finiteOf(raw.min, `${pAt}.min`);
    const max = raw.max === undefined ? undefined : finiteOf(raw.max, `${pAt}.max`);
    if (min !== undefined && max !== undefined && min > max) throw new Error(`${pAt} 的 min 不能大于 max`);
    if ((min !== undefined && fallback < min) || (max !== undefined && fallback > max)) {
      throw new Error(`${pAt}.default 超出范围`);
    }
    const step = raw.step === undefined ? undefined : finiteOf(raw.step, `${pAt}.step`);
    if (step !== undefined && !(step > 0)) throw new Error(`${pAt}.step 必须大于 0`);
    return {
      id: raw.id, label, type: 'number', default: fallback,
      ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }),
      ...(step === undefined ? {} : { step }),
    };
  }
  if (raw.min !== undefined || raw.max !== undefined || raw.step !== undefined) {
    throw new Error(`${pAt} 是 text，不能写 min / max / step`);
  }
  if (typeof raw.default !== 'string') throw new Error(`${pAt}.default 必须是字符串`);
  return { id: raw.id, label, type: 'text', default: raw.default };
}

function paramsOf(raw: unknown, at: string): ActionParamSpec[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0) throw new Error(`${at}.params 必须是非空参数数组`);
  const ids = new Set<string>();
  return raw.map((item, index) => paramOf(item, index, ids, `${at}.params`));
}

function bindingOf(item: Record<string, unknown>, properties: PropertyDefs, at: string): PropertyBinding {
  if (item.event === 'drag') {
    if (item.action !== undefined || item.resolve !== undefined) throw new Error(`${at} 是 drag 绑定，不能写 action / resolve`);
    const hasProps = item.props !== undefined;
    const hasApply = item.apply !== undefined;
    if (hasProps === hasApply) throw new Error(`${at} 的 drag 绑定必须在 props 静态映射和 apply(event, ctx) 函数中二选一`);
    if (hasApply) {
      if (typeof item.apply !== 'function') throw new Error(`${at}.apply 必须是函数`);
      return { event: 'drag', target: 'self', apply: item.apply as never };
    }
    return { event: 'drag', target: 'self', props: dragPropsOf(item.props, properties, at) };
  }
  if (item.event === 'wheel') {
    if (item.props !== undefined || item.action !== undefined || item.resolve !== undefined) {
      throw new Error(`${at} 是 wheel 绑定，不能写 props / action / resolve`);
    }
    if (typeof item.apply !== 'function') throw new Error(`${at} 的 wheel 绑定必须有 apply(event, ctx) 函数`);
    return { event: 'wheel', target: 'self', apply: item.apply as never };
  }
  if (item.event === 'click') {
    if (item.props !== undefined || item.apply !== undefined) throw new Error(`${at} 是 click 绑定，不能写 props / apply`);
    const hasAction = item.action !== undefined;
    const hasResolve = item.resolve !== undefined;
    if (hasAction === hasResolve) {
      throw new Error(`${at} 的 click 绑定必须在 action id 和 resolve(event, ctx) 函数中二选一`);
    }
    if (hasResolve) {
      if (typeof item.resolve !== 'function') throw new Error(`${at}.resolve 必须是函数`);
      return { event: 'click', target: 'self', resolve: item.resolve as never };
    }
    if (typeof item.action !== 'string' || item.action.trim() === '') {
      throw new Error(`${at} 是 click 绑定，action 必须是非空 action id`);
    }
    return { event: 'click', target: 'self', action: item.action };
  }
  throw new Error(`${at} 的 event=${String(item.event)} 不认识：可用 drag / wheel / click`);
}

/** `bindings`：drag / wheel / click，目标试点只收 self；静态 props/action 与事件时计算 apply/resolve 二选一。 */
export function assertCodeBindings(raw: unknown, where: string, properties: PropertyDefs): readonly PropertyBinding[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new Error(`${where} 的 bindings 必须是数组`);
  return raw.map((item: unknown, index: number) => {
    const at = `${where} 的 bindings[${index}]`;
    if (!isRecord(item)) throw new Error(`${at} 必须是绑定对象`);
    const extra = extraKeysOf(item, BINDING_KEYS, at);
    if (extra.length > 0) {
      throw new Error(`${at} 多出 ${extra.join(' / ')}：绑定只许 event · target · props · action · apply · resolve`);
    }
    const target = item.target ?? 'self';
    if (target !== 'self') throw new Error(`${at} 的 target=${String(target)} 不认识：试点只支持 self`);
    return bindingOf(item, properties, at);
  });
}

function actionOf(raw: unknown, properties: PropertyDefs, ids: Set<string>, at: string): ActionWrap {
  if (!isRecord(raw)) throw new Error(`${at} 必须是动作包装对象`);
  const extra = extraKeysOf(raw, ACTION_KEYS, at);
  if (extra.length > 0) {
    throw new Error(`${at} 多出 ${extra.join(' / ')}：动作包装只许 id · label · dur · lockDur · params · writes · expr`);
  }
  if (typeof raw.id !== 'string' || raw.id.trim() === '') throw new Error(`${at} 缺 id`);
  if (ids.has(raw.id)) throw new Error(`${at} 与前面的动作重名："${raw.id}"`);
  ids.add(raw.id);
  const label = typeof raw.label === 'string' && raw.label.trim() !== '' ? raw.label : raw.id;
  const dur = finiteOf(raw.dur, `${at}.dur`);
  if (!(dur > 0)) throw new Error(`${at}.dur 必须大于 0`);
  if (typeof raw.expr !== 'function') throw new Error(`${at}.expr 必须是 (t, base, params) => ({ ... }) 函数`);
  const params = paramsOf(raw.params, at);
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
    ...(params === undefined ? {} : { params }),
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

/** 把一条轨道归一成关键帧：旧式 from → to 等价于首尾两帧（0 / dur）。 */
function trackKeysOf(track: CustomActionTrack, dur: number, where: string): readonly CustomActionKey[] {
  if (track.keys !== undefined) {
    for (const key of track.keys) {
      if (key.t < 0 || key.t > dur + 1e-9) {
        throw new Error(`${where} 的 "${track.prop}" 关键帧 t=${key.t} 超出动作时长 ${dur}s`);
      }
    }
    return track.keys;
  }
  return [{ t: 0, v: track.from ?? 0 }, { t: dur, v: track.to ?? 0 }];
}

/** 关键帧分段插值：越界取端点，段内按动作 easing 缓动。 */
function sampleTrackKeys(keys: readonly CustomActionKey[], time: number, ease: (t: number) => number): number {
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (first === undefined) return 0;
  if (last === undefined || keys.length === 1 || time <= first.t) return first.v;
  if (time >= last.t) return last.v;
  for (let i = 1; i < keys.length; i += 1) {
    const a = keys[i - 1];
    const b = keys[i];
    if (a === undefined || b === undefined || time > b.t) continue;
    const span = b.t - a.t;
    const p = span <= 0 ? 1 : (time - a.t) / span;
    return lerp(a.v, b.v, ease(p));
  }
  return last.v;
}

/**
 * `proto.json` 的 customActions → 与固有动作同形的 ActionWrap。
 * 包装即关键帧（旧 from → to 读取兼容成首尾两帧）；校验属性连续、关键帧时长与 id 冲突。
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
    const tracks: { readonly prop: string; readonly keys: readonly CustomActionKey[] }[] = [];
    for (const track of def.tracks) {
      const prop = properties[track.prop];
      if (prop === undefined) throw new Error(`${at} 引用了未声明的属性 "${track.prop}"`);
      if (!prop.continuous) throw new Error(`${at} 写了离散属性 "${track.prop}"：动作包装只输出连续属性`);
      if (writes.includes(track.prop)) throw new Error(`${at} 重复写了属性 "${track.prop}"`);
      writes.push(track.prop);
      tracks.push({ prop: track.prop, keys: trackKeysOf(track, def.dur, at) });
    }
    const ease = EASINGS[def.easing];
    return {
      id: def.id,
      label: def.label,
      dur: def.dur,
      lockDur: def.lockDur,
      writes,
      expr: (t) => {
        const out: Record<string, number> = {};
        const time = Math.max(0, Math.min(1, t)) * def.dur;
        for (const track of tracks) out[track.prop] = sampleTrackKeys(track.keys, time, ease);
        return out;
      },
    };
  });
}
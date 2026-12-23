// 程序化实例的事件时计算绑定：drag / wheel 当场算属性，click 当场命中并解析要触发的动作。
// 加载期只确认 apply / resolve 是函数；这里负责校验它们返回的补丁 / 动作目标是否合法。
import type {
  ActionParamValue,
  ActionParams,
  BindingContext,
  BindingPatch,
  ClickEventInput,
  ClickResolution,
  DragEventInput,
  PropertyDefs,
  WheelEventInput,
} from '../contract/types.ts';
import { clampPropertyValue } from './action-wrap.ts';

type DragApplyBinding = { readonly event: 'drag'; readonly apply: (event: DragEventInput, ctx: BindingContext) => BindingPatch };
type WheelApplyBinding = { readonly event: 'wheel'; readonly apply: (event: WheelEventInput, ctx: BindingContext) => BindingPatch };
type ClickResolveBinding = { readonly event: 'click'; readonly resolve: (event: ClickEventInput, ctx: BindingContext) => ClickResolution | null };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function patchValuesOf(action: string, properties: PropertyDefs, patch: unknown, ctx: BindingContext): Record<string, number> {
  if (!isRecord(patch)) throw new Error(`${action} 的事件绑定必须返回属性补丁对象`);
  const next: Record<string, number> = { ...ctx.props };
  for (const [id, value] of Object.entries(patch)) {
    const spec = properties[id];
    if (spec === undefined) throw new Error(`${action} 的事件绑定返回了未声明的属性 "${id}"`);
    if (!spec.continuous) throw new Error(`${action} 的事件绑定写了离散属性 "${id}"`);
    if (!spec.writable) throw new Error(`${action} 的事件绑定写了只读属性 "${id}"`);
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`${action} 的事件绑定给属性 "${id}" 返回了非有限数`);
    }
    next[id] = clampPropertyValue(spec, value);
  }
  return next;
}

/** drag / wheel 的 `apply(event, ctx)`：按声明校验补丁、夹到属性范围，返回合并后的完整属性。 */
export function applyEventBinding(
  binding: DragApplyBinding | WheelApplyBinding,
  event: DragEventInput | WheelEventInput,
  ctx: BindingContext,
  properties: PropertyDefs,
): Record<string, number> {
  if (binding.event === 'drag') {
    const patch = binding.apply(event as DragEventInput, ctx);
    return patchValuesOf('drag', properties, patch, ctx);
  }
  const patch = binding.apply(event as WheelEventInput, ctx);
  return patchValuesOf('wheel', properties, patch, ctx);
}

function paramsOfValue(raw: unknown): ActionParams | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) throw new Error('click resolve 的 params 必须是对象');
  const out: Record<string, ActionParamValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      throw new Error(`click resolve 的参数 "${key}" 必须是字符串 / 数 / 布尔`);
    }
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`click resolve 的参数 "${key}" 不是有限数`);
    out[key] = value;
  }
  return out;
}

/** click 的 `resolve(event, ctx)`：当场命中后返回 `{ action, params? }`；null 表示这次点击不触发动作。 */
export function resolveClickBinding(
  binding: ClickResolveBinding,
  event: ClickEventInput,
  ctx: BindingContext,
): ClickResolution | null {
  const raw = binding.resolve(event, ctx);
  if (raw === null) return null;
  if (!isRecord(raw)) throw new Error('click resolve 必须返回 { action, params? } 或 null');
  if (typeof raw.action !== 'string' || raw.action.trim() === '') throw new Error('click resolve 的 action 必须是非空动作 id');
  const params = paramsOfValue(raw.params);
  return params === undefined ? { action: raw.action } : { action: raw.action, params };
}
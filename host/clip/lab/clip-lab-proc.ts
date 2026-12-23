// CLIPLAB 程序化实例工具用的纯数据函数：快照 / 属性关键帧 / 动作烘焙。
// 全部复用 runtime 求值与 core-prop-edit 同一套编辑链，不另写规则，也不认具体素材。
import type { ClipCore, ClipInstance } from '../../../contract/schema/clip-core.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { ActionParams, Material } from '../../../contract/types.ts';
import { clampPropertyValue } from '../../../runtime/action-wrap.ts';
import { evaluateInstanceProps, evaluateInstanceState } from '../../../runtime/core-eval.ts';
import { bakeCoreAction, writeCorePropKey } from '../../app/core-prop-edit.ts';
import { CoreEditError, round4 } from '../../app/core-errors.ts';
import type { ClipLabProcAction, ClipLabProcProperty, ClipLabProcSnapshot } from './clip-lab-proc-types.ts';

const EPS = 1e-6;

export function materialOf(materials: ReadonlyMap<string, Material>, instance: ClipInstance): Material {
  const material = materials.get(instance.proto);
  if (material === undefined) {
    throw new CoreEditError(`实例 "${instance.id}" 的程序化素材 "${instance.proto}" 还没加载或被删除`);
  }
  return material;
}

export function exposedDefaultsOf(material: Material): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, spec] of Object.entries(material.properties)) {
    if (spec.exposed) out[id] = spec.default;
  }
  return out;
}

function propertySnapshot(
  id: string,
  spec: Material['properties'][string],
  value: number,
  track: readonly { readonly t: number; readonly v: number }[] | undefined,
): ClipLabProcProperty {
  const keys = (track ?? []).map((key) => ({ t: key.t, v: key.v }));
  return {
    id,
    label: spec.label,
    ...(spec.group === undefined ? {} : { group: spec.group }),
    default: spec.default,
    ...(spec.min === undefined ? {} : { min: spec.min }),
    ...(spec.max === undefined ? {} : { max: spec.max }),
    ...(spec.step === undefined ? {} : { step: spec.step }),
    ...(spec.unit === undefined ? {} : { unit: spec.unit }),
    continuous: spec.continuous,
    exposed: spec.exposed,
    writable: spec.writable,
    value,
    keyCount: keys.length,
    keys,
  };
}

function actionSnapshots(material: Material, proto: Prototype | undefined): ClipLabProcAction[] {
  const customIds = new Set(proto?.engine === 'code' ? (proto.customActions ?? []).map((item) => item.id) : []);
  return material.actions.map((action) => ({
    id: action.id,
    label: action.label,
    dur: action.dur,
    lockDur: action.lockDur,
    source: customIds.has(action.id) ? 'custom' : 'intrinsic',
    ...(action.params === undefined ? {} : { params: action.params }),
    writes: [...action.writes],
  }));
}

export function buildProcSnapshot(
  clip: ClipCore,
  instance: ClipInstance,
  material: Material,
  proto: Prototype | undefined,
  clipT: number,
): ClipLabProcSnapshot {
  const start = instance.existence.at;
  const end = start + instance.existence.dur;
  const inside = clipT >= start - EPS && clipT <= end + EPS;
  const localT = round4(Math.min(Math.max(clipT - start, 0), instance.existence.dur));
  const locals = evaluateInstanceProps(instance, localT);
  const values: Record<string, number> = {};
  const properties: Record<string, ClipLabProcProperty> = {};
  for (const [id, spec] of Object.entries(material.properties)) {
    const value = locals[id] ?? spec.default;
    values[id] = value;
    properties[id] = propertySnapshot(id, spec, value, instance.propTracks?.[id]);
  }
  return {
    ok: true,
    instanceId: instance.id,
    proto: instance.proto,
    kind: material.kind,
    inside,
    localT,
    values,
    state: { ...evaluateInstanceState(instance, localT) },
    propertyOrder: Object.keys(material.properties),
    properties,
    actions: actionSnapshots(material, proto),
    actionBlocks: [...(instance.actionBlocks ?? [])],
  };
}

export function checkedPropWrite(
  clip: ClipCore,
  instance: ClipInstance,
  material: Material,
  propId: string,
  value: number,
  localT: number,
): ClipCore {
  const spec = material.properties[propId];
  if (spec === undefined) {
    throw new CoreEditError(`素材 "${material.kind}" 没有属性 "${propId}"（可用：${Object.keys(material.properties).join('、') || '无'}）`);
  }
  if (!spec.continuous) throw new CoreEditError(`属性 "${propId}" 不是连续属性，不能写关键帧`);
  if (!spec.writable) throw new CoreEditError(`属性 "${propId}" 是只读的，不能写入`);
  if (!spec.exposed) throw new CoreEditError(`属性 "${propId}" 没有外显，属性面板不可写（exposed=false）`);
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new CoreEditError(`属性 "${propId}" 的值必须是有限数（${String(value)}）`);
  const clamped = clampPropertyValue(spec, value);
  return writeCorePropKey(clip, instance.id, localT, propId, clamped, exposedDefaultsOf(material));
}

export function checkedActionBake(
  clip: ClipCore,
  instance: ClipInstance,
  material: Material,
  actionId: string,
  localT: number,
  fps: number,
  options: { readonly dur?: number; readonly params?: ActionParams; readonly lock?: boolean },
): ClipCore {
  const action = material.actions.find((item) => item.id === actionId);
  if (action === undefined) {
    throw new CoreEditError(
      `素材 "${material.kind}" 没有动作 "${actionId}"（可用：${material.actions.map((item) => item.id).join('、') || '无'}）`,
    );
  }
  const dur = options.dur ?? action.dur;
  return bakeCoreAction(
    clip,
    instance.id,
    action,
    localT,
    fps,
    dur,
    exposedDefaultsOf(material),
    options.params,
    options.lock === true ? true : undefined,
  );
}
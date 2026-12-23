// CLIPLAB 程序化实例操作面的会话胶水：只做「取当前 clip / 找实例 / 换局部时刻 / 走统一写盘」，
// 具体编辑规则全在 clip-lab-proc.ts 与 core-prop-edit.ts，不认具体素材。
import type { ClipCore, ClipInstance } from '../../../contract/schema/clip-core.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { Material } from '../../../contract/types.ts';
import { messageOf } from '../clip-ops.ts';
import type { ClipLab, ClipLabMutation } from '../clip-lab.ts';
import { buildProcSnapshot, checkedActionBake, checkedPropWrite, materialOf } from './clip-lab-proc.ts';

export interface ProcLabOpsHost {
  readonly live: () => {
    readonly session: { readonly current: () => ClipCore | null };
    readonly t: number;
    readonly prototypes: readonly Prototype[];
    readonly procMaterials: ReadonlyMap<string, Material>;
  };
  readonly projectFps: () => number;
  readonly locate: (clip: ClipCore, id: string) => ClipInstance;
  readonly localTime: (instance: ClipInstance, at: number, label: string) => number;
  readonly edit: (make: (clip: ClipCore) => ClipCore, note: string) => Promise<{ readonly result: ClipLabMutation }>;
}

export function createProcLabOps(host: ProcLabOpsHost): Pick<ClipLab, 'proc' | 'procSetProp' | 'procBakeAction'> {
  return {
    proc: (id) => {
      const c = host.live();
      const clip = c.session.current();
      if (clip === null) return { ok: false, error: '当前没有打开片段' };
      try {
        const instance = host.locate(clip, id);
        const material = materialOf(c.procMaterials, instance);
        const proto = c.prototypes.find((item) => item.kind === instance.proto);
        return buildProcSnapshot(clip, instance, material, proto, c.t);
      } catch (error) {
        return { ok: false, error: messageOf(error) };
      }
    },
    procSetProp: async (id, propId, value, at) => {
      const c = host.live();
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      let localT: number;
      let material: Material;
      try {
        const instance = host.locate(base, id);
        material = materialOf(c.procMaterials, instance);
        localT = host.localTime(instance, at ?? c.t, '属性关键帧时刻');
      } catch (error) {
        return { ok: false, error: messageOf(error) };
      }
      const { result } = await host.edit(
        (clip) => checkedPropWrite(clip, host.locate(clip, id), material, propId, value, localT),
        `工具：${id} 在 ${localT}s 自动落帧 ${propId}=${String(value)}`,
      );
      return result.ok ? { ...result, id, localT } : result;
    },
    procBakeAction: async (id, actionId, options = {}) => {
      const c = host.live();
      const base = c.session.current();
      if (base === null) return { ok: false, error: '当前没有打开片段' };
      let localT: number;
      let material: Material;
      try {
        const instance = host.locate(base, id);
        material = materialOf(c.procMaterials, instance);
        localT = host.localTime(instance, options.at ?? c.t, '动作起点');
      } catch (error) {
        return { ok: false, error: messageOf(error) };
      }
      const fps = host.projectFps();
      const { result } = await host.edit(
        (clip) => checkedActionBake(clip, host.locate(clip, id), material, actionId, localT, fps, options),
        `工具：${id} 从 ${localT}s 添加动作 ${actionId}`,
      );
      return result.ok ? { ...result, id, localT } : result;
    },
  };
}
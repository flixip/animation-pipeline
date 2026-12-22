// 绘画区自定义动作包装的落盘：改的是 proto.json 的 customActions，不重载整个工程。
// 与 useBoneEdit 同一条纪律：先上屏、再串行写盘、失败回滚；写盘成功后由 sceneStore → material 自动重载。
import { useCallback, useState } from 'react';
import type { CustomActionDef } from '../../../contract/schema/custom-actions.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { Material } from '../../../contract/types.ts';
import { assertCustomActions } from '../../../runtime/interpreters/code-controls.ts';
import { commitProto } from '../../app/commit-proto.ts';
import { findProto } from '../../lookup.ts';
import { targetOf } from '../../open-project.ts';
import { sceneStore } from '../../scene-store.ts';
import { serialized } from '../../write-queue.ts';
import { applyProto, rollbackProto } from '../hooks/useBoneEdit.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;
type SetError = (value: string | null) => void;
type SetBusy = (value: boolean) => void;

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** 校验 → 乐观上屏 → 串行写 proto.json → 换回回执；失败回滚并返回 false。 */
async function writeCustomActions(
  kind: string,
  material: Material,
  nextCustom: readonly CustomActionDef[],
  setError: SetError,
  setBusy: SetBusy,
): Promise<boolean> {
  const state = sceneStore.get();
  if (state.scene === null || state.root === null) {
    setError('工程还没就绪');
    return false;
  }
  const target = targetOf(state.root);
  if (target === null) {
    setError('工程目录不可用');
    return false;
  }
  const found = findProto(state.scene, kind);
  if (found === null || found.proto.engine !== 'code') {
    setError(`工程里没有可写动作的程序化原型 "${kind}"`);
    return false;
  }
  let nextProto: Prototype;
  try {
    const existing = found.proto.customActions ?? [];
    const customIds = new Set(existing.map((item) => item.id));
    const intrinsic = material.actions.filter((action) => !customIds.has(action.id));
    assertCustomActions(nextCustom, `原型 "${kind}" 的 proto.json`, material.properties, intrinsic);
    nextProto = { ...found.proto, customActions: [...nextCustom] };
  } catch (error) {
    setError(errorText(error));
    return false;
  }
  setBusy(true);
  setError(null);
  applyProto(kind, nextProto, found.path);
  try {
    const result = await serialized(found.path, () => {
      const fresh = sceneStore.get();
      return commitProto(target, found.path, nextProto, fresh.hashes[found.path], found.proto);
    });
    applyProto(kind, result.proto, found.path, result.hash);
    return true;
  } catch (error) {
    rollbackProto(kind, nextProto, found.proto);
    setError(`没写进去：${errorText(error)}`);
    return false;
  } finally {
    setBusy(false);
  }
}

export function useCodeCustomActions(proto: CodeProto | null, material: Material | null) {
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const clearActionError = useCallback(() => setActionError(null), []);

  const saveCustomAction = useCallback(
    async (def: CustomActionDef): Promise<boolean> => {
      if (proto === null || material === null) return false;
      const existing = proto.customActions ?? [];
      const next = existing.some((item) => item.id === def.id)
        ? existing.map((item) => (item.id === def.id ? def : item))
        : [...existing, def];
      return writeCustomActions(proto.kind, material, next, setActionError, setSaving);
    },
    [proto, material],
  );

  const deleteCustomAction = useCallback(
    async (id: string): Promise<boolean> => {
      if (proto === null || material === null) return false;
      const next = (proto.customActions ?? []).filter((item) => item.id !== id);
      return writeCustomActions(proto.kind, material, next, setActionError, setSaving);
    },
    [proto, material],
  );

  return { saving, actionError, clearActionError, saveCustomAction, deleteCustomAction };
}
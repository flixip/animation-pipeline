// 程序化实例默认 placement 的落盘：写 proto.json 的 placement 字段，不重载整个工程。
// 与自定义动作同一条纪律：先上屏、再按文件串行写盘、失败回滚。
import type { CoreTransform } from '../../../contract/schema/clip-core.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';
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

/** 把对象状态写进 proto.json 的 placement：先乐观上屏，再排进该文件写队列换回服务端回执。 */
export async function writeCodePlacement(
  kind: string,
  placement: CoreTransform,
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
    setError(`工程里没有可写对象状态的程序化原型 "${kind}"`);
    return false;
  }
  const codeFound: CodeProto = found.proto;
  const optimistic: Prototype = { ...codeFound, placement: { ...placement } };
  setBusy(true);
  setError(null);
  applyProto(kind, optimistic, found.path);
  try {
    const result = await serialized(found.path, () => {
      const fresh = sceneStore.get();
      const cur = fresh.scene === null ? null : findProto(fresh.scene, kind);
      const curProto = cur === null ? null : cur.proto;
      const prev: CodeProto = curProto !== null && curProto.engine === 'code' ? curProto : codeFound;
      const next: CodeProto = { ...prev, placement: { ...placement } };
      return commitProto(target, found.path, next, fresh.hashes[found.path], prev);
    });
    applyProto(kind, result.proto, found.path, result.hash);
    return true;
  } catch (error) {
    rollbackProto(kind, optimistic, found.proto);
    setError(`没写进去：${errorText(error)}`);
    return false;
  } finally {
    setBusy(false);
  }
}
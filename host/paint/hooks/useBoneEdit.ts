// B7j · 改结构落盘：骨长 / 加子骨 / 绑部件写的是 proto.json，不是 clip
//
// 与四个 clip hook 的差别只在"写哪份文件"：这里按 `path` 找原型、改完整份递回 `postDoc`，
// 写回的那份替换 `scene.prototypes` 里的同一项。**不重载整个工程**——重载会把姿态、播放头
// 一起打回起点，改一根骨长不该有这种副作用。
//
// 2026-12-15：**先上屏、再落盘**。以前是"POST 回来才换内存"，几十到几百毫秒里画布还是旧
// 原型——拖完部件一松手就弹回起手位置（写盘慢时看着像卡死）。现在本地算出的那份先认，
// 写盘回来换成服务端回执；写失败才回滚。写盘本身按文件串行（`host/write-queue.ts`），
// 否则第二次写带着上一次的 base 会被 409 拒掉，画面又"拉回"一次。
import { useCallback, useState } from 'react';
import { sceneStore } from '../../scene-store.ts';
import { targetOf } from '../../open-project.ts';
import { commitProto } from '../../app/commit-proto.ts';
import { findProto } from '../../lookup.ts';
import { serialized } from '../../write-queue.ts';
import { editBoneOf } from '../../../runtime/bones.ts';
import type { BoneEdit } from '../../../runtime/bones.ts';
import { describeShapeEdit } from './bone-edit-text-shape.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';

export interface BoneEditHandle {
  /** 改一根骨的结构。原型不是 fig 或找不到文件时返回 false，理由写进 `status`。 */
  readonly edit: (kind: string, change: BoneEdit) => Promise<boolean>;
  /** 同 `edit`，但把落盘后被选中的骨 id / 新复制实例 id 一起交回（建链、复制要知道选中谁）。 */
  readonly editResult: (kind: string, change: BoneEdit) => Promise<{ ok: boolean; bone: string | null; select?: readonly string[] }>;
  /** 一次提交整份原型（绘画台的编辑事务「完成」）；写回后端校验过的那份。 */
  readonly write: (kind: string, proto: Prototype) => Promise<boolean>;
  readonly status: string | undefined;
  readonly busy: boolean;
}

export function useBoneEdit(): BoneEditHandle {
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const editResult = useCallback(async (kind: string, change: BoneEdit): Promise<{ ok: boolean; bone: string | null; select?: readonly string[] }> => {
    const state = sceneStore.get();
    if (state.scene === null || state.root === null) return { ok: false, bone: null };
    const target = targetOf(state.root);
    if (target === null) return { ok: false, bone: null };
    const found = findProto(state.scene, kind);
    if (found === null) {
      setStatus(`工程里没有原型 "${kind}"：原型表与磁盘不同步，先重开工程`);
      return { ok: false, bone: null };
    }
    // 解释器里的拒绝（如“暂不支持绑定多骨”）是同步 throw，必须一起兜住；
    // 只 try 落盘的话它会变成未捕获的 promise rejection，界面上一个字都不显示。
    let optimistic: Prototype | null = null;
    try {
      const out = editBoneOf(found.proto, change);
      if (out === null) {
        setStatus(`${kind} 不是 fig 原型：没有骨可改`);
        return { ok: false, bone: null };
      }

      setBusy(true);
      // 先上屏：本地算出来的这份就是人刚拖出来的样子，没有理由让它等网络。
      optimistic = out.proto;
      applyProto(kind, out.proto, found.path);
      // 排队：同一份文件的上一次写还没回来就等着（`base` 是乐观锁，撞上会被 409 拒）。
      // `base` 在排到队时才读，所以拿到的是上一次写完之后的最新 hash。
      const result = await serialized(found.path, () => {
        const fresh = sceneStore.get();
        return commitProto(target, found.path, out.proto, fresh.hashes[found.path], found.proto);
      });
      applyProto(kind, result.proto, found.path, result.hash);
      setStatus(describe(change, out.bone, result.ms));
      return { ok: true, bone: out.bone, select: out.select };
    } catch (error) {
      // 写失败就把上屏那份撤掉（只有内存里还是我们那份时才回滚，别盖掉别人后来的编辑）。
      if (optimistic !== null) rollbackProto(kind, optimistic, found.proto);
      const text = error instanceof Error ? error.message : String(error);
      setStatus(text.startsWith('绑定失败') ? text : `没写进去：${text}`);
      return { ok: false, bone: null };
    } finally {
      setBusy(false);
    }
  }, []);

  const edit = useCallback(
    async (kind: string, change: BoneEdit): Promise<boolean> => (await editResult(kind, change)).ok,
    [editResult],
  );

  const write = useProtoWrite(setStatus, setBusy);

  return { edit, editResult, write, status, busy };
}

/** 把某份原型换进内存（`hash` 不给就只换内容：乐观上屏时服务端 hash 还不知道）。 */
export function applyProto(kind: string, proto: Prototype, path: string, hash?: string): void {
  sceneStore.set((prev) => {
    if (prev.scene === null) return prev;
    const prototypes = prev.scene.prototypes.map((item) => (item.kind === kind ? proto : item));
    return {
      ...prev,
      scene: { ...prev.scene, prototypes },
      hashes: hash === undefined ? prev.hashes : { ...prev.hashes, [path]: hash },
    };
  });
}

/** 写盘失败：只在内存里还是"我们上屏的那份"时才退回写之前的版本，别盖掉后来的编辑。 */
export function rollbackProto(kind: string, applied: Prototype, before: Prototype): void {
  const current = sceneStore.get().scene?.prototypes.find((item) => item.kind === kind);
  if (current !== applied) return;
  sceneStore.set((prev) => {
    if (prev.scene === null) return prev;
    const prototypes = prev.scene.prototypes.map((item) => (item.kind === kind ? before : item));
    return { ...prev, scene: { ...prev.scene, prototypes } };
  });
}

/** 整份原型的提交（编辑事务「完成」）：从当前 scene 取路径与 hash，写回后替换那一份。 */
function useProtoWrite(
  setStatus: (value: string | undefined) => void,
  setBusy: (value: boolean) => void,
): (kind: string, proto: Prototype) => Promise<boolean> {
  return useCallback(async (kind: string, proto: Prototype): Promise<boolean> => {
    const state = sceneStore.get();
    if (state.scene === null || state.root === null) return false;
    const target = targetOf(state.root);
    if (target === null) return false;
    const found = findProto(state.scene, kind);
    if (found === null) {
      setStatus(`工程里没有原型 "${kind}"：原型表与磁盘不同步，先重开工程`);
      return false;
    }
    setBusy(true);
    // 整份提交也先上屏：点「完成」到写盘回来这一下不该让刚画的东西退回草稿前的样子。
    applyProto(kind, proto, found.path);
    try {
      const result = await serialized(found.path, () => {
        const fresh = sceneStore.get();
        return commitProto(target, found.path, proto, fresh.hashes[found.path], found.proto);
      });
      applyProto(kind, result.proto, found.path, result.hash);
      setStatus(`已提交「${kind}」这一轮编辑（${result.ms} ms）`);
      return true;
    } catch (error) {
      rollbackProto(kind, proto, found.proto);
      const text = error instanceof Error ? error.message : String(error);
      setStatus(text.startsWith('绑定失败') ? text : `没写进去：${text}`);
      return false;
    } finally {
      setBusy(false);
    }
  }, [setStatus, setBusy]);
}

/** 写盘之后的一句人话（按编辑种类分派；`bone` 是落下去的新骨 id）。 */
function describe(change: BoneEdit, bone: string, ms: number): string {
  switch (change.k) {
    case 'len':
      return `已改 ${change.bone} 长度 → ${change.len}（${ms} ms）`;
    case 'parent':
      return `已把 ${change.bone} 挂到 ${change.parent ?? '根'}（世界位置没动，${ms} ms）`;
    case 'end':
      return `已改 ${change.bone}：长 ${Math.round(change.len)}、朝 ${Math.round(change.worldAng)}°（${ms} ms）`;
    case 'delete':
      return `已删骨 ${change.bone}（${ms} ms）`;
    case 'bone':
      return change.bone === null ? `已把部件 ${change.part} 解绑成无骨（几何没动，${ms} ms）` : `已把部件 ${change.part} 绑到 ${change.bone}（几何没动，${ms} ms）`;
    case 'boneAll':
      return change.bone === null ? `已把 ${change.parts.length} 块一起解绑（几何没动，${ms} ms）` : `已把 ${change.parts.length} 块绑到 ${change.bone}（几何没动，${ms} ms）`;
    case 'bones':
      return `已把 ${change.parts.length} 块绑到 ${change.bones.length} 节骨链（${change.bones.join(' → ')}；已有权重保留，${ms} ms）`;
    case 'unbind':
      return describeUnbind(change, ms);
    case 'rig':
      return `已变换 ${change.bones.length} 节骨树（平移 / 缩放 / 旋转一次落盘，${ms} ms）`;
    case 'root':
      return `已加根骨 ${bone}（竖直、默认长度，${ms} ms）`;
    case 'chain':
      return `已建 ${change.points.length - 1} 节骨链，起点 ${bone}（${ms} ms）`;
    case 'ang':
      return `已改 ${change.bone} 静息角 → ${change.ang}°（${ms} ms）`;
    case 'name':
      return change.name === null ? `已清掉 ${change.bone} 的骨名（${ms} ms）` : `已把 ${change.bone} 改名为「${change.name}」（${ms} ms）`;
    case 'wtR':
    case 'wtRAll':
      return describeWtR(change, ms);
    case 'ik':
      return change.chain === null ? `已取消 IK 链（${ms} ms）` : `已设 IK 链 ${change.chain.join(' → ')}（${ms} ms）`;
    case 'parentAll':
      return `已把 ${change.bones.length} 根骨挂到 ${change.parent ?? '根'} 下（世界位置没动，${ms} ms）`;
    case 'box':
      return `已改部件 ${change.part} 的盒 → ${change.box.w}×${change.box.h}（${ms} ms）`;
    case 'radius':
      return `已改部件 ${change.part} 圆角 → ${change.radius}（${ms} ms）`;
    case 'points':
    case 'weights':
    case 'weightsAll':
    case 'pointAdd':
    case 'pointConnect':
    case 'holeCut':
    case 'pointInsert':
    case 'pointDelete':
    case 'edgeDelete':
    case 'edgeSubdivide':
    case 'faceDelete':
    case 'faceFill':
    case 'edgeDissolve':
    case 'edgePointsDelete':
      return describeShapeEdit(change, ms);
    case 'partAdd':
      return `已加部件 ${change.id} → ${change.box.w}×${change.box.h}（${ms} ms）`;
    case 'rename':
      return change.name === null ? `已清掉部件 ${change.part} 的别名（${ms} ms）` : `已把部件 ${change.part} 改名为「${change.name}」（${ms} ms）`;
    case 'partDelete':
      return `已删部件 ${change.part}（${ms} ms）`;
    case 'strokeErase':
      return `已擦除部件 ${change.part} 的笔迹（${ms} ms）`;
    case 'strokeEraseAll':
      return `已擦除 ${change.edits.length} 处笔迹（${ms} ms）`;
    case 'strokeCutAll':
      return `已擦除 ${change.edits.length} 处笔迹缺口（${ms} ms）`;
    case 'style':
      return `已改部件 ${change.part} 的画法（${ms} ms）`;
    case 'add':
      return `已加骨 ${bone}（挂在 ${change.parent} 下，${ms} ms）`;
    case 'weightsReset':
      return `已重置权重：半径归零，逐点表回全刚体（${ms} ms）`;
    case 'reorder':
      return `已把 ${change.parts.length} 块移到层内${change.where === 'top' ? '顶层' : '底层'}（${ms} ms）`;
    case 'duplicate':
      return `已${change.mirror === true ? '镜像复制' : '复制'} ${change.parts.length} 个实例（${ms} ms）`;
    default:
      return describeLayer(change, bone, ms);
  }
}

/** 影响半径单骨 / 全选骨两种落盘提示。 */
function describeWtR(change: Extract<BoneEdit, { k: 'wtR' | 'wtRAll' }>, ms: number): string {
  return change.k === 'wtR'
    ? `已改 ${change.bone} 的范围归点半径 → ${change.wtR}（${ms} ms）`
    : `已把 ${change.bones.length} 根骨的影响半径统一改成 ${change.wtR}（${ms} ms）`;
}

/** 解绑两种口径的落盘提示（有选中骨 / 整件）。 */
function describeUnbind(change: Extract<BoneEdit, { k: 'unbind' }>, ms: number): string {
  return change.bones.length === 0
    ? `已把 ${change.parts.length} 块整件解绑（几何没动，${ms} ms）`
    : `已断 ${change.parts.length} 块与选中 ${change.bones.length} 根骨的关系（其余绑定没动，${ms} ms）`;
}

/** 图层与部件那些条目的落盘提示。 */
function describeLayer(change: BoneEdit, bone: string, ms: number): string {
  switch (change.k) {
    case 'layerAdd':
      return `已加图层 ${bone || ''}${change.name === undefined ? '' : `「${change.name}」`}（${ms} ms）`;
    case 'layerAddRef':
      return `已导入参考图层 ${bone || ''}（${ms} ms）`;
    case 'refBox':
      return `已调整参考图层的框（${ms} ms）`;
    case 'layerDup':
      return `已复制图层 → ${bone || '新层'}（${ms} ms）`;
    case 'layerDelete':
      return `已删图层 ${change.layer} 及其部件（${ms} ms）`;
    case 'layerMove':
      return `已调整图层 ${change.layer} 的层序 → ${change.to}（${ms} ms）`;
    case 'layerVisible':
      return `已${change.visible ? '显示' : '隐藏'}图层 ${change.layer}（${ms} ms）`;
    case 'layerLock':
      return `已${change.locked ? '锁定' : '解锁'}图层 ${change.layer}（${ms} ms）`;
    case 'layerRename':
      return `已把图层 ${change.layer} 改名为「${change.name}」（${ms} ms）`;
    case 'partLayer':
      return `已把部件 ${change.part} 移入图层 ${change.layer}（${ms} ms）`;
    case 'partVisible':
      return `已${change.visible ? '显示' : '隐藏'}部件 ${change.part}（${ms} ms）`;
    case 'group':
      return `已把 ${change.parts.length} 个实例组合（${ms} ms）`;
    case 'ungroup':
      return `已解组 ${change.parts.length} 个选中实例所在的组合（${ms} ms）`;
    case 'merge':
      return `已合并 ${change.parts.length} 个几何实例（${ms} ms）`;
    case 'trim':
      return `外裁剪完成：下层已裁掉重叠部分（${ms} ms）`;
    case 'trimIn':
      return `内裁剪完成：只保留下层被上层盖住的部分（${ms} ms）`;
    case 'union':
      return `求并完成：已容并成一个外轮廓（${ms} ms）`;
    default:
      return `已提交一次编辑（${ms} ms）`;
  }
}



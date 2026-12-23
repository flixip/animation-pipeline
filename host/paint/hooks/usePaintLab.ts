// 实测控制面（dev only）：把 window.PAINTLAB 的会话胶水从 PaintShell 拆出来。
// 每次渲染重挂一遍——里面的闭包必须拿到最新的 setPart / pending，不能是首帧那份。
import { useEffect } from 'react';
import type { PaintDockLayout } from '../docks/dock-layout.ts';
import type { PaintState } from './usePaintState.ts';
import { exposePaintLab } from '../paint-lab.ts';
import { paintTestHooks } from '../canvas/paint-test-hook.ts';
import { partFromDrag, partFromPoints } from '../ops/paint-create.ts';
import { bonesSnapshot, partsSnapshot } from '../lab/paint-lab-snapshot.ts';
import { geometryOps } from '../lab/paint-lab-geometry.ts';
import { brushOps } from '../lab/paint-lab-brush.ts';
import { poseOps } from '../lab/paint-lab-pose.ts';
import { refOps } from '../lab/paint-lab-ref.ts';
import { codeLabOps } from '../lab/paint-lab-code.ts';

export function usePaintLab(paint: PaintState, docks: PaintDockLayout): void {
  const { scene, mode, editSub, part, selParts, bone, layer, pending, boneChain, setMode } = paint;
  // 实测控制面（dev only）：`window.PAINTLAB`。脚本按 id 选中、按规格创建，不点 UI、不算像素。
  // 每次渲染重挂一遍——里面的闭包必须拿到最新的 setPart / pending，不能是首帧那份。
  useEffect(() => {
    const found = scene.found;
    /** 按规格造一个待定实例并挂上创建会话（`create` 与 `spawn` 共用；与 UI 拖框同一条 `partFrom*`）。 */
    const makePending = (kind: 'rect' | 'circle' | 'line' | 'poly', pts: readonly (readonly [number, number])[]): string | null => {
      const opts = paint.createOpts[kind] ?? {};
      const made = kind === 'rect' || kind === 'circle'
        ? partFromDrag(kind, pts[0] ?? [0, 0], pts[1] ?? [0, 0], opts)
        : partFromPoints(kind, pts, opts);
      if (made === null) return null;
      const source = kind === 'rect' || kind === 'circle'
        ? { tool: kind, a: pts[0] ?? [0, 0], b: pts[1] ?? [0, 0] } as const
        : { tool: kind, points: pts } as const;
      // 走 UI 同一条口径：选了类型（创建开着）+ 待定件挂上，坞里的选项 / 完成 / 取消才是对的
      paint.chooseCreateTool(kind);
      return paint.beginPending(made, null, source);
    };
    exposePaintLab({ code: codeLabOps(paint.code, found?.proto.engine === 'code' ? found.proto : null),
      state: () => ({
        proto: scene.current,
        kind: scene.found?.proto.kind ?? null,
        mode,
        editSub,
        part,
        selParts,
        bone,
        bonesVisible: paint.bonesVisible,
        createOpen: paint.createOpen,
        createTool: paint.createTool,
        pending: pending === null ? null : pending.id,
        boneChain: boneChain.count,
        solid: paint.show.solid,
        docks: [...docks.openIds],
        layer,
        point: paint.point,
        selPoints: [...paint.selPoints],
        edges: paint.edges,
        faces: paint.faces,
        pose: { ...paint.pose },
        weightActive: paint.weight.active,
      }),
      editView: () => paintTestHooks.readEditView(),
      parts: () => partsSnapshot(found, part),
      bones: () => bonesSnapshot(found, {}),
      select: (partId) => {
        if (partId === null) {
          paint.clearSelection();
          return true;
        }
        const exists = partsSnapshot(found, part).some((item) => item.id === partId);
        if (!exists) return false;
        paint.setPart(partId);
        return true;
      },
      selectBone: (boneId) => {
        if (boneId === null) {
          paint.clearSelection();
          return true;
        }
        paint.setBone(boneId);
        return true;
      },
      mode: (next) => {
        setMode(next);
        return next;
      },
      create: (kind, pts) => makePending(kind, pts),
      commit: () => paint.finishCreate(),
      newProto: () => paint.newProto(),
      open: (kind) => {
        if (!(paint.state.scene?.prototypes ?? []).some((item) => item.kind === kind)) return false;
        paint.setKind(kind);
        paint.clearSelection();
        paint.setMode('object');
        return true;
      },
      editBone: async (change) => {
        if (scene.current === null) return { ok: false, bone: null };
        const result = await paint.bones.editResult(scene.current, change);
        return { ok: result.ok, bone: result.bone ?? null };
      },
      addRoot: async () => {
        if (scene.current === null) return null;
        const result = await paint.bones.editResult(scene.current, { k: 'root' });
        return result.ok ? result.bone : null;
      },
      addChild: async (parentId, len) => {
        if (scene.current === null) return null;
        const result = await paint.bones.editResult(scene.current, { k: 'add', parent: parentId, ...(len === undefined ? {} : { len }) });
        return result.ok ? result.bone : null;
      },
      createToggle: () => { paint.toggleCreate(); },
      createPick: (kind) => { paint.chooseCreateTool(kind); },
      cancel: () => paint.cancelPending(),
      remove: (partId) => paint.actions.onDeletePart(partId).then((ok) => { if (ok && part === partId) paint.setPart(null); return ok; }),
      options: (kind, next) => paint.setCreateOpt(kind, next),
      dock: (id, open) => { if (open) docks.open(id); else docks.close(id); },
      fitView: () => paint.fit(),
      solid: (on) => paint.setShow((prev) => ({ ...prev, solid: on })),
      sub: (next) => {
        paint.setEditSub(next);
        return next;
      },
      setBox: (partId, box) => paint.actions.onBoxes([{ id: partId, box }]),
      // dev-only 透传：实例属性坞的字段动作，与坞里的回调同一条链，不加旁路、不改业务行为。
      rename: (partId, name) => { paint.actions.onRename(partId, name); },
      style: (partId, style) => { paint.actions.onStyle(partId, style); },
      alphaPreview: (partId, alpha) => { paint.liveEdit.onPartAlpha(partId, alpha); },
      alphaCommit: (partId, alpha) => { paint.liveEdit.onPartAlphaCommit(partId, alpha); },
      tensionPreview: (partId, tension) => { paint.liveEdit.onStylePreview(partId, { tension }); },
      tensionCommit: (partId, tension) => { paint.liveEdit.onStyleCommit(partId, { tension }); },
      bind: async (partId, boneId) => {
        if (scene.current === null) return false;
        const result = await paint.bones.editResult(scene.current, { k: 'bone', part: partId, bone: boneId });
        return result.ok;
      },
      unbind: async (partId) => {
        if (scene.current === null) return false;
        const result = await paint.bones.editResult(scene.current, { k: 'bone', part: partId, bone: null });
        return result.ok;
      },
      undo: () => paint.undo(),
      redo: () => paint.redo(),
      commitEdit: () => paint.commitDraft(),
      cancelEdit: () => paint.cancelDraft(),
      weightToggle: () => paint.weight.toggle(),
      ...geometryOps(paint),
      ...brushOps(paint),
      ...poseOps(paint),
      ...refOps(paint),
    });
  });
}
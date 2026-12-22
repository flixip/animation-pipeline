// 绘画台画布那一段的 props（从 `PaintShell.tsx` 抽出来只为压 400 行硬线）。
// 只做"取数与回调拼装"，不持状态；`PaintStageBlock` 拿它整包展开给 `<PaintStage>`。
import type { ComponentProps } from 'react';
import { PaintStage } from '../PaintChrome.tsx';
import type { PaintState } from '../PaintShell.tsx';
import { brushStageProps } from '../hooks/paint-brush-session.ts';
import { fieldStageProps } from './paint-field-props.ts';
import { nextEdges, nextFaces, pointCountOf, unionEdges, unionFaces } from '../ops/paint-pick-mutations.ts';
import { hasPartGeometry } from './paint-scene.ts';

export function stagePropsOf(paint: PaintState): ComponentProps<typeof PaintStage> {
  const { found, width, height, tree } = paint.scene;
  const { bone, part, selParts, selBones, skeleton, edit, editSub, skeletonTab, pose, setPose, ik, ikOn, bindPick, superPick, createTool, createOpts, show, fitKey, focus, layer, setBone, setPart, addMode, point, point2, selPoints, edges, faces, actions, beginPending, boneChain, weight, brush, pending } = paint;
  // 有待定实例时画布不再接新的创建手势：先把它「完成 / 取消」定下来（不然再拖一下会把上一件悄悄顶掉）
  const activeTool = createTool !== null && paint.pending === null ? createTool : null;
  return {
    found,
    code: paint.code,
    onNewProto: paint.newProto,
    width,
    height,
    bone,
    selBones,
    part,
    parts: selParts,
    onPickParts: paint.pickParts,
    skeleton,
    bonesVisible: paint.bonesVisible,
    edit,
    editSub,
    skeletonTab,
    weight,
    tree,
    pose,
    ik,
    ikOn,
    bindPick,
    superPick,
    ...pickCallbacks(paint),
    ...bindCallbacks(paint),
    addMode,
    point,
    point2,
    points: selPoints,
    edges,
    faces,
    createTool: activeTool,
    createOpts: activeTool === null ? {} : createOpts[activeTool],
    pendingId: pending?.id ?? null,
    showGrid: show.grid,
    showAxes: show.axes,
    solid: show.solid,
    showOthers: show.others,
    layer,
    step: paint.nudge.step,
    scaleRef: paint.nudge.scaleRef,
    sharedViewRef: paint.viewRef,
    onStep: paint.nudge.setStep,
    refs: paint.refs,
    ...refCallbacks(paint),
    fitKey,
    focus,
    finishKey: boneChain.finishKey,
    cancelKey: boneChain.cancelKey,
    onPick: setBone,
    onPickPart: setPart,
    onAng: actions.onAng,
    onBoneEdit: (bone, change) => { const path = paint.scene.current; if (path !== null) void actions.onBone(path, change); },
    draftHeld: paint.draftHeld,
    onPose: (_boneId, next) => setPose(next),
    onPoseBegin: paint.beginPose,
    onBox: actions.onBox,
    onBoxes: actions.onBoxes,
    onRotates: actions.onRotates,
    onScales: actions.onScales,
    onRigs: actions.onRigs,
    onDraftPart: beginPending,
    onDraftBone: boneChain.draft,
    onBoneDraft: boneChain.onCount,
    ...createCallbacks(paint),
    ...pointEditCallbacks(paint, found),
    ...brushStageProps(brush),
    ...fieldStageProps(paint, part, hasPartGeometry(found, part)),
    onPoints: actions.onPoints,
    onReorder: actions.onReorder,
    onDuplicate: actions.onDuplicate,
    onDeleteSelected: () => { void actions.onDeleteSelection(selParts, selBones).then((ok) => { if (ok) paint.clearSelection(); }); },
  };
}

/** 部件绑定拾取回调与模式。 */
function bindCallbacks(paint: PaintState) {
  return {
    onBindPart: paint.onBindPart,
    onBindBone: paint.onBindBone,
    onBindCancel: paint.bindCancel,
    bindPickMode: paint.bindPickMode,
  };
}

/** 参考图层放置 / 改框 / 选中回调。 */
function refCallbacks(paint: PaintState) {
  return {
    onRefPlace: (box: Parameters<PaintState['refs']['place']>[0]) => { void paint.refs.place(box); },
    onRefBox: (layerId: string, box: Parameters<PaintState['refs']['updateBox']>[1]) => { void paint.refs.updateBox(layerId, box); },
    onPickRefLayer: (layerId: string) => { paint.setLayer(layerId); paint.setPart(null); },
  };
}

/** 超级选择互斥那一条：进超级选择先把绑定拾取收掉。 */
function pickCallbacks(paint: PaintState) {
  const { bindPick, toggleBind, setSuperPick } = paint;
  return {
    onSuperPick: (next: boolean) => {
      if (next && bindPick) toggleBind();
      setSuperPick(next);
    },
  };
}

/** 创建几何的两条交回：骨链整链落完才退创建；拖框太小被丢弃。 */
function createCallbacks(paint: PaintState) {
  const { exitCreate, setCreateNote } = paint;
  return {
    onCreateDone: () => exitCreate(),
    onCreateDiscard: () => setCreateNote('没有落下部件：拖框要拉出明显尺寸，工具仍在'),
  };
}

/** 编辑点 / 边 / 面的选中与落盘点回调（点集改动统一走 onPoints）。 */
function pointEditCallbacks(paint: PaintState, found: PaintState['scene']['found']) {
  const { setPoint, setPoint2, setEdges, setFaces, setAddMode, actions, split, setPart, pickPoints } = paint;
  return {
    onPickPoint: setPoint,
    onPickSecond: (index: number | null) => setPoint2(index),
    onPickPoints: pickPoints,
    onPickEdges: (list: readonly (readonly [number, number])[], additive: boolean) => setEdges((prev) => (additive ? unionEdges(prev, list) : [...list])),
    onPickFaces: (list: readonly number[], additive: boolean) => setFaces((prev) => (additive ? unionFaces(prev, list) : [...list])),
    onAddPoint: (partId: string, next: readonly [number, number]) => {
      actions.onAddPoint(partId, next);
      setPoint(pointCountOf(found, partId));
      setAddMode(null);
    },
    onPickEdge: (edge: [number, number] | null, additive?: boolean) => setEdges((prev) => nextEdges(prev, edge, additive ?? false)),
    onPickFace: (hit: number | null, additive?: boolean) => setFaces((prev) => nextFaces(prev, hit, additive ?? false)),
    facePick: split.facePick,
    onPickFaceSplit: (id: string, face: number) => {
      split.stop();
      void actions.onSplitFace(id, [face]).then((ids) => {
        const next = ids[0];
        if (next !== undefined) { setPart(next); setFaces([]); }
      });
    },
    onInsertPoint: (partId: string, a: number, b: number, at: readonly [number, number]) => {
      actions.onInsertPoint(partId, a, b, at);
      setPoint(a + 1);
    },
  };
}

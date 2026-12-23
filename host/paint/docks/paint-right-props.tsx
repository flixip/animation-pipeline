// `PaintDocks` 的 props 拼装（P2：从 `PaintShell.tsx::PaintRight` 搬出，与 `paint-stage-props.ts` 同一套路）。
//
// 分两段：`docksBaseProps` 管"选了什么 / 什么态 / 三个外挂节点"，`docksEditProps` 管"编辑与创建的回调"。
// `docksPropsOf` 只把它们铺平——谁也不再单独负责 40 行 props。
import type { PaintDocksBase, PaintDocksEdit, PaintDocksProps } from './paint-docks-model.ts';
import type { PaintDockLayout } from './dock-layout.ts';
import { PaintWeightDock } from './PaintWeightDock.tsx';
import { PaintSelectionDock } from './PaintSelectionDock.tsx';
import { PaintBoneBatch } from './PaintBoneBatch.tsx';
import { PaintLogDock } from './PaintLogDock.tsx';
import { PaintCodeDock } from '../code/PaintCodeDock.tsx';
import { RefDock } from './RefDock.tsx';
import { LayerDock } from './LayerDock.tsx';
import { brushDockProps } from '../hooks/paint-brush-session.ts';
import { fieldDockProps } from '../canvas/paint-field-props.ts';
import { edgeDockActions } from './paint-edge-actions.ts';
import { poseWeightMarks } from '../canvas/paint-weight-marks.ts';
import type { PaintState } from '../PaintShell.ts';

/** 选择集出现（多选 / 对象态选了骨）时替代「实例属性」；编辑·骨架时附带「骨架共同能力」。 */
function boneBatchOf(paint: PaintState) {
  const { scene, edit, editSub, selBones, weight, actions } = paint;
  const found = scene.found;
  if (!edit || editSub !== 'bone' || selBones.length === 0 || found?.proto.engine !== 'fig') return null;
  return (
    <PaintBoneBatch
      proto={found.proto}
      bones={selBones}
      onEdit={(change) => { if (scene.current !== null) void actions.onBone(scene.current, change); }}
      onEditLive={(change, session) => { if (scene.current !== null) void actions.onBoneLive(scene.current, change, session); }}
      onEditEnd={actions.onBoneLiveEnd}
      showBuffer={weight.showBuffer}
      onShowBuffer={weight.setShowBuffer}
    />
  );
}

function selectionDockOf(paint: PaintState) {
  const { selParts, selBones, scene, policy, clearSelection, pickPartsRaw, removePart, removeBone, actions } = paint;
  // 单选（含对象态只选一根骨）不走「选中」坞：对象态那根骨由「骨属性」坞（shape）接手。
  if (!(selParts.length + selBones.length > 1)) return null;
  return (
    <PaintSelectionDock
      found={scene.found}
      parts={selParts}
      bones={selBones}
      boneBatch={boneBatchOf(paint)}
      onClear={clearSelection}
      onRemovePart={removePart}
      onRemoveBone={removeBone}
      unbindReason={policy.actions.unbind.reason}
      onDeleteSelected={() => { void actions.onDeleteSelection(selParts, selBones).then((ok) => { if (ok) clearSelection(); }); }}
      onUnbind={() => { actions.onUnbind(selParts, selBones); }}
      onGroup={() => { void actions.onGroup(selParts); }}
      onUngroup={() => { void actions.onUngroup(selParts).then((ids) => { if (ids.length > 0) pickPartsRaw(ids, false); }); }}
      onArea={(op, ids) => { void actions.onArea(op, ids).then((next) => { if (next.length > 0) pickPartsRaw(next, false); }); }}
      bindPickMode={paint.bindPickMode}
      bindEnabled={paint.mode === 'object'}
      onBind={paint.toggleBind}
      onRelBind={paint.toggleRelBind}
    />
  );
}

/** 选了什么 / 什么态 / 三个外挂节点（参考图、日志、归点坞）。 */
function docksBaseProps(paint: PaintState, layout: PaintDockLayout): PaintDocksBase {
  const { scene, policy, part, layer, skeleton, edit, editSub, skeletonTab, setSkeletonTab, setEditSub, pose, ik, ikOn, setIkChain, clearIk, toggleIk, weight, actions, refs, log, resetPose, selBones, toggleBind, toggleRelBind } = paint;
  const { found, tree, node } = scene;
  return {
    refReady: paint.refReady,
    onExtractTexture: (id) => { void paint.extractPartTexture(id); },
    onClearTexture: (id) => paint.clearPartTexture(id),
    found,
    node,
    tree,
    bone: paint.bone,
    part,
    layer,
    skeleton,
    policy,
    edit,
    editSub,
    skeletonTab,
    selBones,
    onSkeletonTab: setSkeletonTab,
    onEnterBone: () => setEditSub('bone'),
    pose,
    ik,
    ikOn,
    weight,
    onBoneLive: (path, change, session) => { if (scene.current !== null) void actions.onBoneLive(path, change, session); },
    onBoneLiveEnd: actions.onBoneLiveEnd,
    weightDock: <PaintWeightDock weight={weight} node={node} path={found?.path ?? ''} onBone={actions.onBone} onBoneLive={actions.onBoneLive} onBoneLiveEnd={actions.onBoneLiveEnd} />,
    selectionDock: selectionDockOf(paint),
    codeDock: found?.proto.engine === 'code' ? <PaintCodeDock proto={found.proto} code={paint.code} layout={layout} /> : null,
    refDock: <RefDock refs={refs} />,
    logDock: <PaintLogDock entries={log.entries} />,
    layerDock: (
      <LayerDock
        proto={found?.proto.engine === 'fig' ? found.proto : null}
        layerId={layer}
        mode={paint.mode}
        pull={paint.pull}
        onEdit={(edit) => { void actions.onLayer(edit); }}
        onPreview={paint.liveEdit.onLayerPreview}
        onCommit={paint.liveEdit.onLayerCommit}
        onPull={paint.togglePull}
      />
    ),
    weightMarks: poseWeightMarks({ weight }),
    onResetPose: resetPose,
    bindPickMode: paint.bindPickMode,
    onBindToggle: toggleBind,
    onRelBind: toggleRelBind,
    onSetIk: setIkChain,
    onClearIk: clearIk,
    onToggleIk: toggleIk,
    onNewProto: paint.newProto,
  };
}

/** 编辑 / 创建 / 拾取的回调（含三份现成的 props 拼装：画笔、引力场、边动作）。 */
function docksEditProps(paint: PaintState): PaintDocksEdit {
  const { actions, scene, part, setPart, setPoint, setPoint2, edges, setEdges, faces, setFaces, addMode, setAddMode, point, point2, selPoints, createTool, chooseCreateTool, createOpts, setCreateOpt, pending, finishCreate, cancelPending, boneChain, addRoot, setShow, show, setBone, filletSessions } = paint;
  return {
    filletSessions,
    addMode,
    point,
    point2,
    points: selPoints,
    edges,
    faces,
    createTool,
    createOpts: createTool === null ? {} : createOpts[createTool],
    onDeleteSelection: actions.onDeleteSelection,
    hasPending: pending !== null,
    bonePending: boneChain.count > 0,
    pendingName: pending?.part.name ?? null,
    onFinishCreate: boneChain.count > 0 ? boneChain.finish : finishCreate,
    onCancelCreate: boneChain.count > 0 ? boneChain.cancel : cancelPending,
    show,
    onShow: setShow,
    onTool: chooseCreateTool,
    onCreateOpt: (next) => { if (createTool !== null) setCreateOpt(createTool, next); },
    onAddRoot: addRoot,
    onAddMode: setAddMode,
    onConnect: (a, b) => {
      if (part !== null) actions.onConnect(part, a, b);
      setPoint2(null);
    },
    onDeletePoints: (id, indices) => {
      if (id === null || indices.length === 0) return;
      void actions.onDeletePoints(id, indices).then((ok) => {
        if (ok) { setPoint(null); setPoint2(null); }
      });
    },
    onPick: setBone,
    onBone: (path, change) => {
      const before = change.k === 'delete' ? scene.tree.find((item) => item.id === change.bone) : null;
      void actions.onBone(path, change)?.then((ok) => {
        if (ok === true && change.k === 'delete') setBone(before?.parent ?? scene.tree.find((item) => item.id !== change.bone)?.id ?? null);
      });
    },
    onBindPart: actions.onBindPart,
    onUnbindBone: (id, bone) => { actions.onUnbind([id], [bone]); },
    onUnbind: (id, bone) => { actions.onUnbind([id], bone === undefined || bone === null ? [] : [bone]); },
    onPickPart: setPart,
    facePick: paint.split.facePick,
    onSplitFacePick: paint.split.start,
    onBox: actions.onBox,
    onBoxPreview: paint.liveEdit.onBoxPreview,
    onBoxCommit: paint.liveEdit.onBoxCommit,
    onRadius: actions.onRadius,
    onRadiusPreview: paint.liveEdit.onRadiusPreview,
    onRadiusCommit: paint.liveEdit.onRadiusCommit,
    onStyle: actions.onStyle,
    onStylePreview: paint.liveEdit.onStylePreview,
    onStyleCommit: paint.liveEdit.onStyleCommit,
    onAlpha: paint.liveEdit.onPartAlpha,
    onAlphaEnd: paint.liveEdit.onPartAlphaCommit,
    onRename: actions.onRename,
    onDeletePart: (id) => { void actions.onDeletePart(id).then((ok) => { if (ok) setPart(null); }); },
    onEdgesChange: setEdges,
    ...brushDockProps(paint.brush),
    ...fieldDockProps(paint),
    ...edgeDockActions(actions, part, edges, () => setEdges([]), faces, () => setFaces([]), (id) => { setPart(id); setFaces([]); }),
  };
}

export function docksPropsOf(paint: PaintState, layout: PaintDockLayout): PaintDocksProps {
  return { layout, ...docksBaseProps(paint, layout), ...docksEditProps(paint) };
}

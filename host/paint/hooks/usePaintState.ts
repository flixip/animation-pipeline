// 绘画台台面的状态与写盘手柄（从 `PaintShell.tsx` 按职责拆出）。
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { PaintRefHandle } from './usePaintRef.ts';
import { extractRefTexture } from '../ops/paint-ref-texture.ts';
import type { CanvasViewSnapshot } from '../ops/paint-ref-texture.ts';
import type { ShapeTextureOf } from '../../../runtime/interpreters/fig-texture.ts';
import { partAbilitiesOf, partTextureOf } from '../../../runtime/interpreters/part-kind.ts';
import type { FilletSessions } from '../docks/fillet-session.ts';
import { useSnap } from '../../store/useSnap.ts';
import { sceneStore } from '../../scene-store.ts';
import { urlParamOf } from '../../nav.ts';
import { useBoneEdit } from './useBoneEdit.ts';
import { useProtoCreate } from './useProtoCreate.ts';
import { usePaintDraft } from './usePaintDraft.ts';
import { usePaintProject } from './usePaintProject.ts';
import { usePaintPull } from './usePaintPull.ts';
import { usePaintNudge } from './usePaintNudge.ts';
import { usePaintRef } from './usePaintRef.ts';
import { usePaintLog } from './usePaintLog.ts';
import { objectLiveEditOf, shownSceneOf } from '../ops/paint-live-edit.ts';
import type { PaintPreviewHandle } from '../ops/paint-live-edit.ts';
import { usePaintHistory, usePaintUndo } from './usePaintHistory.ts';
import type { Box } from '../../../contract/types.ts';
import { focusLayerOf } from '../canvas/paint-layer-focus.ts';
import { usePaintPose } from './usePaintPose.ts';
import { usePaintSelection } from './usePaintSelection.ts';
import { usePaintCreateFlow } from './usePaintCreateSession.ts';
import { usePaintBoneChain } from './usePaintBoneChain.ts';
import { usePaintIk } from './usePaintIk.ts';
import { usePaintBind } from './usePaintBind.ts';
import { makeEditToolsPack, usePaintEditTools } from './use-paint-edit-tools.ts';
import { usePaintMode } from './usePaintMode.ts';
import { usePaintCode } from '../code/usePaintCode.ts';
import { paintPolicyFor } from '../ops/paint-policy-input.ts';
import { paintActions } from '../ops/paint-mutations.ts';
import { withPendingActions } from '../ops/paint-pending.ts';
import { layerOfPart, paintScene } from '../canvas/paint-scene.ts';
import { useDockWidth, usePaintSideWidth, usePaintTree } from './use-paint-layout.ts';
import type { PaintView } from '../PaintChrome.tsx';
import type { PaintShow } from '../docks/ViewDock.tsx';

// 绘画台的「显示 / 视图」与会话适配：只活在这一页，不进 proto。
const DEFAULT_SHOW: PaintShow = { grid: true, axes: true, others: true, solid: false, cameraMask: true };

function usePaintDisplay() {
  const [show, setShow] = useState<PaintShow>(DEFAULT_SHOW);
  const [fitKey, setFitKey] = useState(0);
  return {
    show,
    setShow,
    fitKey,
    fit: (): void => setFitKey((value) => value + 1),
  };
}

// 对象态的"实时预览层"（M3-07 引出）：拖动滑块时只改这份本地副本，松手才写一次盘。
//
// 为什么需要它：对象态"完成即写盘"，没有编辑态那样的草稿。若每次 input 都 POST，
// 一次拖动会写出几十个版本、撤销只能回到上一帧（`.bak` 只有一级），也违背
// `todo-draw-completion §6`「拖动期间只改浮层，松手落盘；不每帧 POST」。
// 这里只存"当前素材 + 预览后的整份 proto"，显示层拿它替身；不做撤销、不碰磁盘。
function usePaintPreview(): PaintPreviewHandle {
  const [held, setHeld] = useState<{ readonly kind: string; readonly proto: Prototype } | null>(null);
  const show = useCallback((kind: string, proto: Prototype): void => setHeld({ kind, proto }), []);
  const clear = useCallback((): void => setHeld(null), []);
  return { kind: held?.kind ?? null, proto: held?.proto ?? null, show, clear };
}

/**
 * 台面的取数：状态（选哪份素材、哪个视图、选中的骨/部件、对象还是骨架、要不要路径面板）、
 * 写盘手柄、由状态算出的素材与骨树。
 */
export function usePaintState() {
  const state = useSnap(sceneStore, (snapshot) => snapshot);
  const [kind, setKind] = useState<string | null>(() => urlParamOf('proto'));
  const [view, setView] = useState<PaintView>('assets');
  const { open, setOpen, toggle: toggleTree } = usePaintTree();
  const sideW = usePaintSideWidth();
  const dockW = useDockWidth();
  const sharedViewRef = useRef<CanvasViewSnapshot | null>(null);
  const refsRef = useRef<PaintRefHandle | null>(null);
  const [superPick, setSuperPick] = useState(false); // 超级选择（实例压暗成底图，穿透取最底层）：对象态拾取模式，不写盘
  const [fieldOn, setFieldOn] = useState(false);
  const [fieldR, setFieldR] = useState(14);
  /** M3-01 视角锚定：换 key 就让画布 fit 到这个盒（层包围盒）。 */
  const [focus, setFocus] = useState<{ box: Box; key: number } | null>(null);
  const { pose, setPose, resetPose, beginPose, undoStep: poseUndo, redoStep: poseRedo, canUndo: poseCanUndo, canRedo: poseCanRedo } = usePaintPose(kind);
  const display = usePaintDisplay();
  const log = usePaintLog();
  const [layer, setLayer] = useState<string | null>(null);
  const bones = useBoneEdit();
  const protoCreate = useProtoCreate();
  const sceneBase = paintScene(state, kind, null);
  const {
    part, bone, selParts, selBones, setPart, setBone, pickParts, pickPartsRaw, removePart, removeBone,
    clearSelection, syncParts, syncBones, selPoints, point, point2, setPoint, setPoint2, pickPoints,
    edges, setEdges, faces, setFaces, addMode, setAddMode, clearEditSelection,
  } = usePaintSelection(sceneBase.found, (id) => layerOfPart(sceneBase, id), setLayer);
  const baseScene = paintScene(state, kind, bone);
  const boneChain = usePaintBoneChain(bones, baseScene, setBone);
  const createFlow = usePaintCreateFlow({
    baseScene, bones, part, pickPart: setPart, layer, refsRef, viewRef: sharedViewRef, cancelBoneChain: boneChain.cancel,
  });
  const {
    createOpts, setCreateOpt, pending, pendingScene, beginPending, commitPending, cancelPending, updatePending,
    movePendingBox, rotatePendingPart, scalePendingPart, createNote, setCreateNote, createTool, createOpen,
    toggleCreate, chooseCreateTool, exitCreate, finishCreate, applyCreateTool,
  } = createFlow;
  useEffect(() => { setLayer(null); }, [kind]);
  /** 骨架显隐（draw 的 `sk.visible`，本页会话态不写盘）：图层列表顶上「骨架」行的眼睛按钮切换；
      换素材时回默认显示，别让上一份素材藏起来的骨架把新素材也藏了。 */
  const [bonesVisible, setBonesVisible] = useState(true);
  const toggleBones = (): void => setBonesVisible((prev) => !prev);
  const selectedPartDef = baseScene.found?.proto.engine === 'fig' ? baseScene.found.proto.parts.find((item) => item.id === part) : undefined;
  // 草稿里新拆出的部件还不在已提交原型里：能力未知就放行（undefined），别把编辑态切子面拦住；没选中才是 null（拦）。
  const selectedPartCaps = selectedPartDef !== undefined
    ? partAbilitiesOf(selectedPartDef)
    : (part === null ? null : undefined);
  const modeState = usePaintMode({
    tree: baseScene.tree,
    bone,
    part,
    partCaps: selectedPartCaps,
    say: (message, bad) => log.push(message, bad),
    bonesVisible,
    setBone,
    clearPart: () => setPart(null),
    clearEditSelection,
    cancelPending,
    cancelBoneChain: boneChain.cancel,
    setCreateTool: applyCreateTool,
    resetPose,
    setFieldOn,
  });
  const { mode, editSub, skeletonTab, setMode, setEditSub, setSkeletonTab } = modeState;
  const skeleton = mode === 'skeleton';
  const edit = mode === 'edit';
  const draft = usePaintDraft(pendingScene, mode, bones, () => setMode('object'));
  // 对象态滑块的实时预览（M3-07）：拖动只改本地替身，松手才写一次盘（§6「不每帧 POST」）。
  const preview = usePaintPreview();
  // 圆角实时会话（draw `filletState`）：按素材/部件存基准快照；换素材 / 提交 / 取消时清掉。
  const filletSessions = useRef<FilletSessions>(new Map()).current;
  const scene = shownSceneOf(draft, pendingScene, preview, bone);
  const code = usePaintCode(scene.found?.proto.engine === 'code' ? scene.found.proto : null, state.root, state.scene?.project.fps ?? 30);
  // kind 为空时画布已按「第一份素材」认到 current：把状态回填到同一口径，面板别再说「未选素材」。
  useEffect(() => {
    if (kind === null && scene.current !== null) setKind(scene.current);
  }, [kind, scene.current]);
  // 部件 / 骨表都以"当前可见的那份"为准（编辑态是草稿）：拆面会造出新部件、加子骨会造出新骨，
  // 剪枝不能拿已提交版本当权威（否则点刚加的子骨会立刻被剔出选择集）。写在渲染里只改 ref，紧接着的剪枝 effect 就能读到。
  syncParts(scene.found?.proto.engine === 'fig' ? scene.found.proto.parts.map((item) => item.id) : null);
  syncBones(scene.found?.proto.engine === 'fig' ? scene.found.proto.bones.map((item) => item.id) : null);

  const actionBones = { ...bones, edit: draft.edit, editResult: draft.editResult, editLive: draft.editLive, endLive: draft.endLive, cancelLive: draft.cancelLive };
  const actions = withPendingActions(paintActions(scene.current, actionBones), pending, {
    rebox: movePendingBox, rotate: rotatePendingPart, scale: scalePendingPart,
  });
  // 参考图层（proto.layers 里的 kind:'ref'）：写盘复用图层动作；选中新层由 setLayer 接管。
  const refs = usePaintRef(scene.found?.proto ?? null, layer, actions.onLayer, setLayer, scene.found?.path ?? '');
  refsRef.current = refs;
  /** 当前可见素材（编辑态是草稿）里选中部件的静息纹理；没有 = null。 */
  const partTextureOfId = (id: string | null): ShapeTextureOf | null => {
    if (id === null || scene.found?.proto.engine !== 'fig') return null;
    const target = scene.found.proto.parts.find((item) => item.id === id);
    return target === undefined ? null : (partTextureOf(target) ?? null);
  };
  /** 编辑态·面能力：按选中图形外接盒从当前参考图抠纹理并写进画布草稿（走 style / 撤销）。 */
  const extractPartTexture = async (id: string): Promise<void> => {
    if (scene.found?.proto.engine !== 'fig') return;
    const target = scene.found.proto.parts.find((item) => item.id === id);
    if (target === undefined || !partAbilitiesOf(target).texture) { log.push('只有闭合图形可以提取纹理', true); return; }
    if (refs.textureSource === null || refs.textureSource.img === null) { log.push('请先在「参考图」坞添加一张参考图', true); return; }
    const result = await extractRefTexture(refs.textureSource, sharedViewRef.current, target.box);
    if (result.texture === null) { log.push(`参考图纹理提取失败：${result.error ?? '未知错误'}`, true); return; }
    if (await actions.onStyle(id, { texture: result.texture })) log.push('已从参考图提取纹理');
  };
  const clearPartTexture = (id: string): void => { void actions.onStyle(id, { texture: null }); };
  const { ik, ikOn, setIkChain, clearIk, toggleIk } = usePaintIk(
    scene.found?.proto.engine === 'fig' ? scene.found.proto : null,
    scene.tree,
    bone,
    (next) => {
      if (scene.current === null) return;
      void actions.onBone(scene.current, next === null ? { k: 'ik', chain: null } : { k: 'ik', chain: next.chain, enabled: next.enabled });
    },
  );
  const policy = paintPolicyFor(scene, mode, editSub, skeletonTab, bone, part, layer, selParts.length > 0 ? selParts : (part === null ? [] : [part]), selBones.length || (bone === null ? 0 : 1), bonesVisible);
  const bind = usePaintBind(actions.onBindParts, selParts, selBones, part, mode, (children, parentId) => {
    if (scene.current !== null) void actions.onBone(scene.current, { k: 'parentAll', bones: children, parent: parentId });
  });
  const undo = usePaintUndo(draft, () => { setBone(null); setPart(null); setMode('object'); });
  const history = usePaintHistory(mode, draft, { undoStep: poseUndo, redoStep: poseRedo, canUndo: poseCanUndo, canRedo: poseCanRedo }, undo);
  const nudge = usePaintNudge({ proto: scene.found?.proto.engine === 'fig' ? scene.found.proto : null, pose, edit, selParts, part, point, point2, points: selPoints, apply: actions.onPartEdit }); // M3-08：步长在右键面板改，缩放由画布回填（scaleRef）
  const { weight, split, brush } = usePaintEditTools(makeEditToolsPack({
    mode, setMode, setBone, setCreateTool: applyCreateTool, cancelPending, setAddMode, setEditSub,
    selParts, selBones, actions, clearSelection, history, nudge,
    weight: { proto: scene.found?.proto ?? null, kind: scene.current, bone, mode, editSub, action: policy.actions.weight, edit: actionBones.edit },
    facePick: [mode === 'object'],
    brush: [{ found: scene.found, mode, part, layer, viewScaleRef: nudge.scaleRef, commit: actions.onBrushCommit, commitErase: actions.onEraseStrokes, commitEraseAll: actions.onEraseStrokesAll, commitCutAll: actions.onCutStrokesAll, setPart }],
    deleteSel: { mode, part, point, point2, points: selPoints, edges, faces, editSub },
    setPoint, setPoint2, setEdges, setFaces,
  }));
  const { newProto, duplicateProto, renameProto, deleteProto } = usePaintProject(protoCreate, setKind, setBone, setPart, setMode, log.push);
  /** 迁入实例（M3-04）：拾取态在 `usePaintPull`，这里只把写盘动作接上。 */
  const { pull, pullMsg, togglePull, pullPart } = usePaintPull(
    mode,
    kind,
    scene.found?.proto.engine === 'fig' ? scene.found.proto : null,
    actions.onPartPull,
  );
  /** 图层行准星：把视图锚定到这一层（空层 / 非 fig 素材不动）。 */
  const focusLayer = (layerId: string): void => focusLayerOf(scene, pose, setFocus, layerId);
  // 换素材时回默认显示，别让上一份素材藏起来的骨架把新素材也藏了；圆角会话也跟着清（别拿旧基准去还原新素材）。
  useEffect(() => { setBonesVisible(true); filletSessions.clear(); }, [scene.current, filletSessions]);
  return { state, code, kind, setKind, view, setView, open, setOpen, toggleTree, sideW, dockW, bonesVisible, toggleBones, bone, setBone, part, setPart, pickParts, pickPartsRaw, removePart, removeBone, clearSelection, selParts, selBones, layer, setLayer, point, setPoint, point2, setPoint2, selPoints, pickPoints, editSub, setEditSub, edges, setEdges, faces, setFaces, split, brush, addMode, setAddMode, superPick, setSuperPick, createNote, setCreateNote, mode, setMode, skeleton, edit, skeletonTab, setSkeletonTab, pose, setPose, resetPose, ik, ikOn, setIkChain, clearIk, toggleIk, createTool, createOpen, toggleCreate, chooseCreateTool, exitCreate, finishCreate, createOpts, setCreateOpt, ...display, bones: actionBones, protoCreate, newProto, scene, actions, policy, weight, bindPick: bind.on !== null, bindPickMode: bind.on, toggleBind: bind.toggle, toggleRelBind: bind.toggleRel, bindCancel: bind.cancel, onBindBone: bind.pickBone, onBindPart: bind.pickPart, draftDirty: mode === 'edit' && draft.dirty, draftHeld: draft.heldDirty, draftStatus: mode === 'edit' ? draft.status : undefined, commitDraft: () => { filletSessions.clear(); draft.commit(); }, cancelDraft: () => { filletSessions.clear(); draft.cancel(); }, filletSessions, undo: history.undo, undoStatus: history.status ?? undo.status, undoBusy: undo.busy, fieldOn, fieldR, setFieldOn, setFieldR, focus, focusLayer, nudge, liveEdit: objectLiveEditOf(pendingScene.current, draft.proto !== null && draft.dirty ? draft.proto : pendingScene.found?.proto, preview, actions), pull, togglePull, pullPart, pullMsg, redo: history.redo, canUndo: history.canUndo, canRedo: history.canRedo, refs, viewRef: sharedViewRef, refReady: refs.ready, partTexture: partTextureOfId, extractPartTexture, clearPartTexture, log, duplicateProto, renameProto, deleteProto, beginPose, pending, commitPending, cancelPending, beginPending, boneChain, addRoot: () => { void boneChain.addRoot().then((ok) => { if (ok) { filletSessions.clear(); draft.reset(); } }); } };
}

/** 台面状态这一包的形状（`paint-stage-props` 等纯拼装文件用它当参数类型）。 */
export type PaintState = ReturnType<typeof usePaintState>;

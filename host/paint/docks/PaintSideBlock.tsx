// 绘画区左侧的「侧栏」块（素材清单 → 该素材的图层）：从旧的副侧栏升为唯一侧栏。
// 只负责把 `paint` 那一包按回调拆给 `PaintSide`；收放走外层 `.leftdock.panel-closed`。
import { PaintSide } from './PaintSide.tsx';
import { sideStateOf, sideViewFor } from './paint-side-model.ts';
import type { PaintState } from '../PaintShell.ts';

export function PaintSideBlock({ paint }: { readonly paint: PaintState }) {
  const { state, kind, view, setView, open, setOpen, part, setPart, layer, setLayer, setKind, setBone, newProto, actions } = paint;
  const { bone, bonesVisible, toggleBones } = paint;
  const sideState = sideStateOf(state, paint.scene);
  return (
    <PaintSide
      open={open}
      onCollapse={() => setOpen(false)}
      state={sideState}
      kind={kind}
      current={paint.scene.current}
      view={view}
      part={part}
      onPickPart={setPart}
      layer={layer}
      onPickLayer={(id) => { setLayer(id); setPart(null); }}
      bone={bone}
      bonesVisible={bonesVisible}
      onPickBone={(id) => { setBone(id); }}
      onToggleBones={toggleBones}
      onLayerAdd={() => { void actions.onLayer({ k: 'layerAdd' }).then((id) => { if (id !== null) setLayer(id); }); }}
      onLayerDup={(id) => { void actions.onLayer({ k: 'layerDup', layer: id }).then((next) => { if (next !== null) setLayer(next); }); }}
      onLayerDelete={(id) => { void actions.onLayer({ k: 'layerDelete', layer: id }).then(() => { setLayer(null); setPart(null); }); }}
      onLayerEdit={(change) => { void actions.onLayer(change); }}
      onLayerPreview={paint.liveEdit.onLayerPreview}
      onLayerCommit={paint.liveEdit.onLayerCommit}
      onFocusLayer={paint.focusLayer}
      onBack={() => setView('assets')}
      mode={paint.mode}
      pull={paint.pull}
      onPull={paint.togglePull}
      onPick={(next) => {
        setKind(next);
        setBone(null);
        setPart(null);
        setLayer(null);
        setView(sideViewFor(state, next, 'layers'));
        setOpen(true);
      }}
      onNewProto={newProto}
      onProtoDup={paint.duplicateProto}
      onProtoRename={paint.renameProto}
      onProtoDelete={paint.deleteProto}
    />
  );
}

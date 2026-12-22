// 侧栏的入参形状与两路分派：`PaintSide` 只决定"给素材面板还是给图层管理器"。
//
// 侧栏的字段本来就是"图层管理器那一组 + 素材 / 工程视图自己的几项"，
// 所以 `PaintSideProps` 直接复用 `PaintLayersProps`，两边不会各写一份同名字段。
import type { SceneState } from '../../scene-store.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { PaintView } from '../PaintChrome.tsx';
import type { PaintLayersProps } from './layers-model.ts';
import { findProto } from '../../lookup.ts';

/**
 * 侧栏视图收口：程序化实例（engine:'code'）没有图层概念，永远不进入图层选择器。
 * 素材行被选中时请求 'layers'，若它是 code 就留在素材清单（右栏调属性 / 动作）。
 */
export function sideViewFor(state: SceneState, kind: string | null, requested: PaintView): PaintView {
  if (requested !== 'layers' || kind === null || state.scene === null) return requested;
  const found = findProto(state.scene, kind);
  return found?.proto.engine === 'code' ? 'assets' : requested;
}

/**
 * 侧栏看到的场景：编辑草稿 / 预览优先，与画布同一份。
 * 编辑态的显隐改的是草稿；若侧栏仍读已提交版本，眼睛会一直按旧值发同一个编辑（隐藏后再也发不出显示）。
 */
export function sideStateOf(
  state: SceneState,
  shown: { readonly current: string | null; readonly found: { readonly proto: Prototype } | null },
): SceneState {
  const proto = shown.found?.proto;
  if (state.scene === null || proto === undefined || shown.current === null) return state;
  const index = state.scene.prototypes.findIndex((item) => item.kind === shown.current);
  if (index < 0 || state.scene.prototypes[index] === proto) return state;
  const prototypes = state.scene.prototypes.map((item, at) => (at === index ? proto : item));
  return { ...state, scene: { ...state.scene, prototypes } };
}

export type PaintSideProps = PaintLayersProps & {
  readonly view: PaintView;
  /** 素材树是否展开（Ctrl+B / 底栏「收起」）。收起时整栏做成已收态（draw 的 `.panel-closed`）。 */
  readonly open: boolean;
  /** 底栏「收起 ‹」：与 Ctrl+B、竖条上的入口同一条动作。 */
  readonly onCollapse: () => void;
  /** 画布认到的素材（兜底 kind 未回填）。 */
  readonly current?: string | null;
  readonly onPick: (kind: string) => void;
  /** 素材清单里的「＋」：新建一份空白原型（与右侧坞的空态入口同一动作）。 */
  readonly onNewProto: () => void;
  /** M4-01～03：draw 对「工程」的复制 / 重命名 / 删除，在本工程是**素材**。 */
  readonly onProtoDup: (kind: string | null) => void;
  readonly onProtoRename: (kind: string | null) => void;
  readonly onProtoDelete: (kind: string | null) => void;
};

export type AssetsProps = {
  readonly state: SceneState;
  readonly kind: string | null;
  readonly onPick: (kind: string) => void;
  readonly onNewProto: () => void;
  readonly onProtoDup: (kind: string | null) => void;
  readonly onProtoRename: (kind: string | null) => void;
  readonly onProtoDelete: (kind: string | null) => void;
};

/** 显式列出，`PaintSide` 里不再解 30 个名；少给一个 tsc 会报。 */
export const assetsOf = (p: PaintSideProps): AssetsProps => ({
  state: p.state,
  kind: p.kind,
  onPick: p.onPick,
  onNewProto: p.onNewProto,
  onProtoDup: p.onProtoDup,
  onProtoRename: p.onProtoRename,
  onProtoDelete: p.onProtoDelete,
});

export const layersOf = (p: PaintSideProps): PaintLayersProps => ({
  state: p.state,
  kind: p.kind,
  current: p.current,
  part: p.part,
  layer: p.layer,
  bone: p.bone,
  bonesVisible: p.bonesVisible,
  onPickPart: p.onPickPart,
  onPickLayer: p.onPickLayer,
  onPickBone: p.onPickBone,
  onToggleBones: p.onToggleBones,
  onLayerAdd: p.onLayerAdd,
  onLayerDup: p.onLayerDup,
  onLayerDelete: p.onLayerDelete,
  onLayerEdit: p.onLayerEdit,
  onLayerPreview: p.onLayerPreview,
  onLayerCommit: p.onLayerCommit,
  onFocusLayer: p.onFocusLayer,
  mode: p.mode,
  pull: p.pull,
  onPull: p.onPull,
  onBack: p.onBack,
});

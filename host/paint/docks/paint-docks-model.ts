// `PaintDocks` 的入参类型（P2：从 `PaintChrome.tsx` 的函数签名里搬出来）。
//
// 这块是"右坞的总闸"：三种态（对象 / 编辑 / 骨架）各自的坞都从这里拿同一份会话状态。
// 类型单独一份，函数里只剩分发——否则 `check-size` 会把 90 多行类型算进函数体。
import type { BoneEdit, BoneNode } from '../../../runtime/bones.ts';
import type { ReactNode } from 'react';
import type { Box } from '../../../contract/types.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { PaintWeightMarks } from '../canvas/paint-weight-marks.ts';
import type { PartStyle } from '../canvas/PartBox.tsx';
import type { PaintSubdivide, Shape } from './edit-point-dock-model.ts';
import type { BrushDock } from './CreateDock.tsx';
import type { PaintShow } from './ViewDock.tsx';
import type { PaintAddMode, PaintEditSub } from '../canvas/paint-points.ts';
import type { PaintDockLayout, PaintDockId } from './dock-layout.ts';
import type { CreateOptions, PaintCreateTool } from '../ops/paint-create.ts';
import type { PaintPolicy } from '../ops/paint-policy.ts';
import type { PaintWeightHandle } from '../hooks/usePaintWeight.ts';
import type { FilletSessions } from './fillet-session.ts';

/** 分两组拼装用（`paint-right-props.tsx` 的两个 helper 各交一组），合起来才是 `PaintDocksProps`。 */
export type PaintDocksProps = PaintDocksBase & PaintDocksEdit;

/** 组一：选了什么 / 什么态 / 三个外挂节点。 */
export type PaintDocksBase = {
  /** 参考图是否已加载（创建坞的「从参考图提取纹理」与面属性提取按钮用）。 */
  readonly refReady?: boolean;
  readonly onExtractTexture?: (part: string) => void;
  readonly onClearTexture?: (part: string) => void;
  /** 坞的显隐注册表（draw 的 `dockRegistry`）。没给 = 全显示（旧行为）。 */
  readonly layout?: PaintDockLayout;
  /** 坞头 × 关掉某张卡之后的联动（退对应工具），由壳来给；「视图」菜单勾掉也是同一条。 */
  readonly onCloseDock?: (id: PaintDockId) => void;
  readonly found: { readonly proto: Prototype; readonly path: string } | null;
  readonly node: BoneNode | null;
  readonly tree: readonly BoneNode[];
  readonly bone: string | null;
  /** 当前会话层；创建几何时落这一层。 */
  readonly layer?: string | null;
  /** 对象态选中的部件（`null` = 没选）。 */
  readonly part: string | null;
  /** 对象态选中的骨整组（含 active）；「骨属性」坞靠它认"单选一根骨"。 */
  readonly selBones?: readonly string[];
  readonly skeleton: boolean;
  readonly policy: PaintPolicy;
  readonly edit?: boolean;
  readonly editSub?: PaintEditSub;
  readonly skeletonTab?: 'tree' | 'pose';
  readonly onSkeletonTab?: (next: 'tree' | 'pose') => void;
  readonly onEnterBone?: () => void;
  readonly pose?: Readonly<Record<string, number>>;
  readonly onResetPose?: () => void;
  /** 编辑 · 骨架的归点坞；由 `PaintShell` 组装，避免这里再长一段 props。 */
  readonly weightDock?: ReactNode;
  /** 归点会话：骨架结构的「权重」分区与归点坞共用同一份句柄。 */
  readonly weight?: PaintWeightHandle;
  /** 连续输入（影响半径）实时写入草稿：同会话只占一步撤销。 */
  readonly onBoneLive?: (path: string, change: BoneEdit, session: string) => void;
  readonly onBoneLiveEnd?: () => void;
  /** 多选时的「选中」坞；非空时不再显示单块「实例属性」。 */
  readonly selectionDock?: ReactNode;
  /** 程序化实例的「实例属性」坞（属性面板 + 动作分区）；fig 素材为空。 */
  readonly codeDock?: ReactNode;
  /** 参考图（M3-09）：由 `PaintRight` 组装成节点递进来，坞只管摆位置。 */
  readonly refDock?: ReactNode;
  /** 日志（M3-10）：同上，显隐由坞注册表 `log` 决定（顶部「视图」菜单）。 */
  readonly logDock?: ReactNode;
  /** 图层属性（draw `#dock-layer`）：当前层的改名 / 整层不透明度 / 迁入实例。 */
  readonly layerDock?: ReactNode;
  /** 骨架姿态的缓冲 / 前置轮廓开关；与归点坞共用同一份会话状态。 */
  readonly weightMarks?: PaintWeightMarks;
  readonly ik?: readonly string[] | null;
  readonly ikOn?: boolean;
  /** 对象态绑定 / 换父骨拾取状态与入口。 */
  readonly bindPickMode?: 'bone' | 'part' | 'relChild' | 'relParent' | null;
  readonly onBindToggle?: () => void;
  readonly onRelBind?: (kind: 'child' | 'parent', bone: string | null) => void;
  readonly onSetIk?: () => void;
  readonly onClearIk?: () => void;
  readonly onToggleIk?: () => void;
  /** 空坞主操作：新建一份空白素材（found 为 null 时的 EmptyState 按钮）。 */
  readonly onNewProto?: () => void;
};

/** 组二：编辑 / 创建 / 拾取的回调与它们的即时状态。 */
export type PaintDocksEdit = {
  readonly addMode?: PaintAddMode | null;
  readonly point?: number | null;
  readonly point2?: number | null;
  /** 编辑态多选点全集（框选可超两点）。 */
  readonly points?: readonly number[];
  readonly edges?: readonly (readonly [number, number])[];
  readonly faces?: readonly number[];
  readonly createTool?: PaintCreateTool | null;
  readonly createOpts?: CreateOptions;
  readonly show?: PaintShow;
  readonly onShow?: (next: PaintShow) => void;
  readonly onTool?: (tool: PaintCreateTool | null) => void;
  readonly onCreateOpt?: (next: CreateOptions) => void;
  readonly hasPending?: boolean;
  readonly bonePending?: boolean;
  readonly pendingName?: string | null;
  readonly onFinishCreate?: () => void;
  readonly onCancelCreate?: () => void;
  readonly onAddMode?: (next: PaintAddMode | null) => void;
  readonly onConnect?: (a: number, b: number) => void;
  readonly onDeletePoints?: (part: string, indices: readonly number[]) => void;
  readonly onHoleCut?: () => void;
  /** 细分实时会话（点「细分边」立即按默认段数分，改段数实时重刷）。 */
  readonly onSubdivideLive?: PaintSubdivide;
  /** 结束细分实时会话（「应用」）。 */
  readonly onSubdivideEnd?: () => void;
  /** 取消细分实时会话（「取消」）。 */
  readonly onSubdivideCancel?: () => void;
  /** 三角化实时生成 / 调密度、应用、取消。 */
  readonly onTriangulateLive?: (density: number, from?: import('./edit-point-dock-model.ts').Shape) => Promise<boolean>;
  readonly onTriangulateEnd?: () => void;
  readonly onTriangulateCancel?: () => void;
  /** 从选中独立边围面（M1-02）。 */
  readonly onFillEdges?: () => void;
  /** 融并选中边（M1-03）。 */
  readonly onDissolveEdges?: () => void;
  readonly onDeleteEdge?: () => void;
  /** 删边 + 两端点（M1-04）。 */
  readonly onEdgePointsDelete?: () => void;
  /** 边圆角（M1-05）：实时滑块，`from` 是会话基准快照。 */
  readonly onFilletEdges?: (edges: readonly (readonly [number, number])[], pct: number, segs: number, from?: Shape) => void;
  /** 面圆角（M1-06）。 */
  readonly onFilletFaces?: (faces: readonly number[], pct: number, segs: number, from?: Shape) => void;
  /** 结束圆角会话（旧「应用」口径；draw 无此钮，圆角会话已改为按几何指纹自动复用）。 */
  readonly onFilletEnd?: () => void;
  /** 取消圆角会话（圆角子面板「取消」）：草稿回滚到进入子面板之前。 */
  readonly onFilletCancel?: () => void;
  /** 恢复 / 清空边选择（圆角 / 细分取消回到线属性坞时用）。 */
  readonly onEdgesChange?: (edges: readonly (readonly [number, number])[]) => void;
  /** 圆角实时会话：按「素材路径:部件 + 边/面模式」存基准快照，避免反复拖圆角叠点。 */
  readonly filletSessions?: FilletSessions;
  /** 两档删面（M1-07）：删除整面 / 删面清边。 */
  readonly onDeleteFace?: () => void;
  readonly onDeleteFaceClean?: () => void;
  readonly onMeltFace?: () => void;
  readonly onDissolveFace?: () => void;
  readonly onSplitFace?: () => void;
  /** 对象态拆面拾取（M1-09 · E11）：当前在拾取哪块实例的面。 */
  readonly facePick?: string | null;
  readonly onSplitFacePick?: (part: string) => void;
  /** 手绘会话（M2-01）：转给创建坞的画笔按钮组。 */
  readonly brush?: BrushDock;
  readonly onBrushFinish?: () => void;
  /** 引力场（M2-04）：坞里的开关与半径。 */
  readonly field?: { readonly on: boolean; readonly r: number; readonly toggle: () => void; readonly setR: (next: number) => void } | null;
  /** 在骨架树里点一根骨（与画布上点骨同一条：只改选中，不写盘）。 */
  readonly onPick: (bone: string, additive?: boolean) => void;
  readonly onBone: (path: string, change: BoneEdit) => void;
  readonly onBindPart: (part: string, bone: string | null) => void;
  /** 按骨解绑（只断这一根骨关系，保留同链其它绑定）。 */
  readonly onUnbindBone?: (part: string, bone: string) => void;
  readonly onPickPart: (part: string | null) => void;
  readonly onBox: (part: string, box: Box) => void;
  readonly onBoxPreview?: (part: string, box: Box) => void;
  readonly onBoxCommit?: (part: string, box: Box) => void;
  readonly onRadius: (part: string, radius: number) => void;
  readonly onRadiusPreview?: (part: string, radius: number) => void;
  readonly onRadiusCommit?: (part: string, radius: number) => void;
  readonly onStyle: (part: string, style: PartStyle) => void;
  /** 滑杆（填充透明度 / 平滑）：拖动只预览（不落盘），松手写一条 style。 */
  readonly onStylePreview?: (part: string, style: PartStyle) => void;
  readonly onStyleCommit?: (part: string, style: PartStyle) => void;
  /** 素材自带透明度（M3-07）：拖动只预览，松手写一次。 */
  readonly onAlpha?: (part: string, alpha: number) => void;
  readonly onAlphaEnd?: (part: string, alpha: number) => void;
  readonly onAddRoot?: () => void;
  readonly onRename?: (part: string, name: string | null) => void;
  readonly onDeletePart?: (part: string) => void;
  /** 解除某块实例的绑定：给了 bone 只断这一根，没给才整件解绑。 */
  readonly onUnbind?: (part: string, bone?: string | null) => void;
  /** 对象态删除选择集（部件直接删、骨按整棵子树删）：「骨属性」坞的删骨树走这条链。 */
  readonly onDeleteSelection?: (parts: readonly string[], bones: readonly string[]) => Promise<boolean>;
};

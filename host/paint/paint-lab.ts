// `window.PAINTLAB`：给实测脚本用的**可控**入口，照 draw 的 `window.DRAWLAB`（`apps/paint/src/agent.js`）。
//
// 为什么要有它（用户 2026-12-17 定的口径）：
//   点 UI 的脚本一改布局就全要重调；而且"点不到"会被误判成"功能坏了"。
//   draw 那边 agent 是直接按 id 选中、按规格创建、按 id 开关坞的——脚本只描述**要什么状态**，
//   不描述"手指怎么点"。这里照同样一套做，脚本里不再出现坐标。
//
// 边界：
//   - 只在 dev 挂（`import.meta.env.DEV`），生产构建里这段不生效；
//   - 只调本页已有的动作（setPart / setMode / beginPending / commitPending / 坞开关 / fit），
//     不新开旁路、不直接改 proto——写盘仍然走 `bones.edit` 那一条链；
//   - 读的 `box` / `points` 是契约里的原值（骨局部坐标），不在这里换算第二次。
import type { ActionParams, Box, PropertyBinding, PropertyDefs, PropertySpec } from '../../contract/types.ts';
import type { BoneEdit } from '../../runtime/bones.ts';
import type { PaintCodeObjectState } from './code/paint-code-object.ts';
import type { CodeEventModes, CodePointerEvent } from './code/usePaintCodeInteraction.ts';
import type { PaintDockId } from './docks/dock-layout.ts';
import type { EraseMode } from './ops/paint-brush-metrics.ts';
import type { CreateOptions, PaintCreateTool } from './ops/paint-create.ts';
import type { PaintEditView } from './canvas/paint-test-edit.ts';

const env = (import.meta as unknown as { env?: { DEV?: boolean } }).env;

export interface PaintLabPart {
  readonly id: string;
  readonly name: string | null;
  readonly type: string;
  readonly box: Box;
  /** 实例世界坐标（含自转、骨帧与 unit）：四角均值 / 四角 AABB / 四角，供绑定调试与行为断言。 */
  readonly worldCenter: { readonly x: number; readonly y: number };
  readonly worldBox: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly worldCorners: readonly { readonly x: number; readonly y: number }[];
  readonly points: number;
  readonly faces: number;
  readonly wires: number;
  /** 手绘笔迹条数（含擦除掩码；几何实例挂的笔迹也计入）。 */
  readonly strokes: number;
  readonly bound: boolean;
  /** 基准骨（坐标帧）；没绑 = null。 */
  readonly bone: string | null;
  /** 全部绑定关系（基准骨 + `binds` 去重；单骨长度 1，多骨长度 > 1）——测试直接断言关系，不猜 DOM。 */
  readonly binds: readonly string[];
  readonly selected: boolean;
}

/** 一根骨的只读快照（结构字段 + 静息世界骨段；测试点骨 / 断言骨链不必猜像素）。 */
export interface PaintLabBone {
  readonly id: string;
  readonly parent: string | null;
  readonly x: number;
  readonly y: number;
  readonly ang: number;
  readonly len: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface PaintLabState {
  readonly proto: string | null;
  readonly kind: string | null;
  readonly mode: string;
  readonly editSub: string;
  readonly part: string | null;
  readonly selParts: readonly string[];
  readonly bone: string | null;
  readonly createTool: string | null;
  readonly bonesVisible: boolean;
  /** 「创建」开着（工具条那颗点亮）：还没挑类型时 createTool 为 null，坞里只摆「可创建类别」。 */
  readonly createOpen: boolean;
  readonly pending: string | null;
  readonly boneChain: number;
  readonly solid: boolean;
  readonly docks: readonly string[];
  readonly layer: string | null;
  /** 当前选中的第一个点下标（编辑态点选中）；没选 = null。 */
  readonly point: number | null;
  /** 全部选中点 / 边 / 面（与 `editView` 高亮同源）。 */
  readonly selPoints: readonly number[];
  readonly edges: readonly (readonly [number, number])[];
  readonly faces: readonly number[];
  /** 当前会话姿态增量（骨 id → 度；不写盘）。 */
  readonly pose: Readonly<Record<string, number>>;
  /** 归点笔刷是否真的拿着（只有编辑 · 骨可激活）。 */
  readonly weightActive: boolean;
}

/** 手绘笔刷坞的当前参数（`setBrush` / `paintStroke` 共用同一套阈值与换算）。 */
export interface PaintLabBrush {
  readonly on: boolean;
  readonly eraser: EraseMode;
  readonly color: string;
  readonly width: number;
  readonly alpha: number;
  readonly count: number;
  readonly target: string | null;
}

export interface PaintStrokeOptions {
  readonly color?: string;
  /** 窗口归一粗细（与画笔坞 `width` 同口径，0.002–0.08），不是素材单位线宽。 */
  readonly width?: number;
  readonly alpha?: number;
  /** 落点部件：缺省按当前 UI 口径（编辑态选中 paint/shape 则追加，否则新建）；null = 强制新建。 */
  readonly part?: string | null;
  readonly layer?: string;
  readonly name?: string;
  readonly id?: string;
}

export interface PaintStrokeInput extends PaintStrokeOptions {
  readonly points: readonly (readonly [number, number])[];
  readonly erase?: boolean;
}

export interface PaintLabIk {
  readonly chain: readonly string[];
  readonly enabled: boolean;
}

/** 图层快照（含参考图层）：测试 / agent 直接断言层序、锁定、框，不靠猜 DOM。 */
export interface PaintLabRef {
  readonly id: string;
  readonly name: string;
  readonly kind: 'paint' | 'ref';
  readonly visible: boolean;
  readonly locked: boolean;
  readonly opacity: number;
  readonly parts: number;
  readonly active: boolean;
  readonly src: string | null;
  readonly fileName: string | null;
  readonly w: number | null;
  readonly h: number | null;
  readonly box: Box | null;
}

/** 程序化实例动作声明的只读摘要：固有动作与 proto.json 自定义包装共用一张表。 */
export interface PaintLabCodeAction {
  readonly id: string;
  readonly label: string;
  readonly dur: number;
  readonly lockDur: boolean;
  readonly source: 'intrinsic' | 'custom';
  readonly params?: readonly { readonly id: string; readonly label: string; readonly type: string; readonly default: unknown }[];
  readonly writes: readonly string[];
}

/** 程序化实例会话快照（只读；值口径与素材属性 dock 同源）。 */
export interface PaintLabCodeState {
  readonly loaded: boolean;
  readonly kind: string | null;
  readonly selected: boolean;
  readonly props: Readonly<Record<string, number>>;
  readonly state: ActionParams;
  readonly object: PaintCodeObjectState;
  readonly eventModes: CodeEventModes;
  readonly properties: PropertyDefs;
  readonly editableProps: readonly string[];
  readonly bindings: readonly PropertyBinding[];
  readonly actions: readonly PaintLabCodeAction[];
  readonly playback: { readonly actionId: string; readonly label: string; readonly progress: number; readonly dur: number; readonly frames: number } | null;
  readonly notice: string | null;
  readonly actionError: string | null;
  readonly saving: boolean;
}

/** 一帧完整状态快照：values 省略的字段按当前属性 dock 现值补齐（与 UI「记录当前状态」同口径）。 */
export interface PaintLabCodeFrameInput {
  readonly t: number;
  readonly values?: Readonly<Record<string, number>>;
}

export interface PaintLabCodeActionInput {
  readonly id?: string;
  readonly label: string;
  readonly dur?: number;
  readonly easing?: 'linear' | 'inOut';
  readonly frames: readonly PaintLabCodeFrameInput[];
}

export interface PaintLabCodeResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly id?: string;
}

/** 程序化实例的通用操作面：只走既有属性 dock / 事件调试 / 自定义包装写盘链，不认具体素材。 */
export interface PaintLabCodeOps {
  state(): PaintLabCodeState;
  contract(kind?: string): Pick<PaintLabCodeState, 'kind' | 'properties' | 'editableProps' | 'bindings' | 'actions'> | null;
  select(on: boolean): boolean;
  setProps(patch: Readonly<Record<string, number>>): { readonly ok: boolean; readonly error?: string; readonly props?: Readonly<Record<string, number>> };
  setProp(id: string, value: number): { readonly ok: boolean; readonly error?: string; readonly props?: Readonly<Record<string, number>> };
  reset(): void;
  setEvent(event: CodePointerEvent, on: boolean): boolean;
  trigger(actionId: string, params?: ActionParams): boolean;
  stop(): void;
  saveAction(input: PaintLabCodeActionInput): Promise<PaintLabCodeResult>;
  deleteAction(id: string): Promise<PaintLabCodeResult>;
}

export interface PaintLab {
  /** 一眼看全当前状态（脚本的断言都从这里读，不再去 DOM 里猜）。 */
  readonly state: () => PaintLabState;
  /** 程序化实例（当前打开的是 engine:'code' 素材时）的契约驱动操作面；几何素材不受影响。 */
  readonly code: PaintLabCodeOps;
  /** 当前帧编辑态的点 / 边 / 面快照（与 `window.__paintEdit()` 同一份）；非编辑态 = null。 */
  readonly editView: () => PaintEditView | null;
  /** 当前素材的部件表。 */
  readonly parts: () => readonly PaintLabPart[];
  /** 当前素材的图层表（底→顶；参考图层带 src / box / 文件名）。 */
  readonly refs: () => readonly PaintLabRef[];
  /** 等待画布框定的待放参考图（没有 = null）。 */
  readonly refPending: () => { readonly name: string; readonly w: number; readonly h: number } | null;
  /** 把待放参考图按给定世界框落成参考图层（与画布拖虚线框同一条 layerAddRef 链）；返回新层 id。 */
  readonly refPlace: (box: Box) => Promise<string | null>;
  /** 改参考图层的世界框（与画布拖框 / 拖角同一条 refBox 链）；返回是否写盘成功。 */
  readonly refBox: (layerId: string, box: Box) => Promise<boolean>;
  /** 直接选中一块（不点画布）；传 null = 清空选择。 */
  readonly select: (partId: string | null) => boolean;
  /** 直接选中一根骨（不点画布）；传 null = 清空选择。 */
  readonly selectBone: (boneId: string | null) => boolean;
  /** 切模式：object / edit / skeleton。 */
  readonly mode: (next: 'object' | 'edit' | 'skeleton') => string;
  /**
   * 按规格创建，不拖框。`pts` 是**素材局部坐标**：
   * rect / circle 传两个角点；line / poly 传整串点。
   * 返回待定实例 id（还没写盘），接着调 `commit()` 落盘。
   */
  readonly create: (kind: 'rect' | 'circle' | 'line' | 'poly', pts: readonly (readonly [number, number])[]) => string | null;
  /** 工具条「创建」点一下：点亮但不预选任何类型（坞里只摆「可创建类别」）；再调一次 = 关掉。 */
  readonly createToggle: () => void;
  /** 坞里点类型；传 null = 取消选中，回到只摆「可创建类别」那一步。 */
  readonly createPick: (kind: PaintCreateTool | null) => void;
  /** 待定实例写盘；返回服务端是否收下。 */
  readonly commit: () => Promise<boolean>;
  /** 新建空白原型并选中（与素材栏「＋」同一动作）；返回新 kind。 */
  readonly newProto: () => Promise<string | null>;
  /** 打开 / 切换素材（只改当前 kind；不点侧栏）。 */
  readonly open: (kind: string) => boolean;
  /** 当前素材的骨架快照（骨结构 + 静息世界骨段）。 */
  readonly bones: () => readonly PaintLabBone[];
  /** 直接跑一条骨 / 结构编辑（与 UI 同一条 `bones.editResult` 链；对象态写盘、编辑态落草稿）。 */
  readonly editBone: (change: BoneEdit) => Promise<{ readonly ok: boolean; readonly bone: string | null }>;
  /** 加根骨，返回新骨 id（对象态直接落盘）。 */
  readonly addRoot: () => Promise<string | null>;
  /** 在父骨末端加子骨，返回新骨 id（对象态直接落盘）。 */
  readonly addChild: (parentId: string, len?: number) => Promise<string | null>;
  /** 丢掉待定实例。 */
  readonly cancel: () => void;
  /** 删一块（写盘）；测试清理自己造的东西用。 */
  readonly remove: (partId: string) => Promise<boolean>;
  /** 改创建选项（圆角 / 顶点数 / 正方形…），等价于坞里拖滑杆。 */
  readonly options: (kind: PaintCreateTool, next: CreateOptions) => void;
  /** 按 id 开关坞。 */
  readonly dock: (id: PaintDockId, open: boolean) => void;
  /** 打回「适配素材」（顶栏那颗）。 */
  readonly fitView: () => void;
  /** 实色预览开关。 */
  readonly solid: (on: boolean) => void;
  /** 切编辑子态（点 / 线 / 面 / 骨）——等价于点工具条上那几颗。 */
  readonly sub: (next: 'point' | 'edge' | 'face' | 'bone') => string;
  /** 选中哪些边（不点画布）；传 null = 清空。 */
  readonly edges: (list: readonly (readonly [number, number])[] | null) => void;
  /** 选中哪些面（不点画布）；传 null = 清空。 */
  readonly faces: (list: readonly number[] | null) => void;
  /** 选中哪些点（编辑 · 点；additive=true 与现选择集合并）。 */
  readonly selectPoints: (indices: readonly number[], additive?: boolean) => void;
  /** 按当前选中的边细分 n 段（不传 = 坞里的默认 4 段）：编辑态落草稿，对象态直接写盘。 */
  readonly subdivide: (n?: number) => Promise<boolean>;
  /** 整块替换一块部件的点集（编辑态落草稿）——"改一下看看完成 / 取消亮不亮"用。 */
  readonly setPoints: (partId: string, points: readonly (readonly [number, number])[]) => Promise<boolean>;
  /** 几何增量编辑（点坐标为素材局部坐标，与 `setPoints` 同口径）：编辑态落草稿，对象态写盘。 */
  readonly addPoint: (partId: string, point: readonly [number, number]) => Promise<boolean>;
  readonly connectPoints: (partId: string, a: number, b: number) => Promise<boolean>;
  readonly insertPoint: (partId: string, a: number, b: number, point: readonly [number, number]) => Promise<boolean>;
  readonly movePoint: (partId: string, index: number, point: readonly [number, number]) => Promise<boolean>;
  readonly deletePoint: (partId: string, index: number) => Promise<boolean>;
  readonly deleteEdge: (partId: string, edges: readonly (readonly [number, number])[]) => Promise<boolean>;
  readonly fillEdges: (partId: string, edges: readonly (readonly [number, number])[]) => Promise<boolean>;
  readonly cutHole: (partId: string, edges: readonly (readonly [number, number])[]) => Promise<boolean>;
  /** 改一整只盒（对象态写盘；返回服务端是否收下）。 */
  readonly setBox: (partId: string, box: Box) => Promise<boolean>;
  /** 改别名（实例属性坞「名称」）；null = 清掉别名。dev-only 透传，不走 UI。 */
  readonly rename: (partId: string, name: string | null) => void;
  /** 改画法（填色 / 描边 / 线宽）：与坞里 onStyle 同一条链。dev-only 透传。 */
  readonly style: (partId: string, style: { readonly fill?: string | null; readonly stroke?: string | null; readonly lineWidth?: number | null }) => void;
  /** 一次给多块上色（逐个走同一条 style 链；编辑态全部落草稿，对象态逐块写盘）。 */
  readonly styleMany: (partIds: readonly string[], style: { readonly fill?: string | null; readonly stroke?: string | null; readonly lineWidth?: number | null }) => Promise<boolean>;
  /** 透明度拖动中：只进预览替身，不落盘（照 PartAlphaField 的 onChange）。 */
  readonly alphaPreview: (partId: string, alpha: number) => void;
  /** 透明度松手：把最终值写一次盘（照 PartAlphaField 的 onAlphaEnd）。 */
  readonly alphaCommit: (partId: string, alpha: number) => void;
  /** 平滑拖动中：只进预览替身，不落盘（照 PartStrokeFields 的 onChange）。 */
  readonly tensionPreview: (partId: string, tension: number) => void;
  /** 平滑松手：一条 style 落盘（照 PartStrokeFields 的 onPointerUp）。 */
  readonly tensionCommit: (partId: string, tension: number) => void;
  /** 绑到一根骨（追加关系：同链多骨累积，跨链拒绝；几何不动）。dev-only 透传。 */
  readonly bind: (partId: string, boneId: string) => Promise<boolean>;
  /** 整件解绑（与坞里「解除绑定」同一条链）。dev-only 透传。 */
  readonly unbind: (partId: string) => Promise<boolean>;
  /** 撤销 / 重做：按当前模式走各自的分域路由（编辑态 = 会话草稿栈）。 */
  readonly undo: () => void;
  readonly redo: () => void;
  /** 编辑会话的「完成」/「取消」（工具栏那两颗）。 */
  readonly commitEdit: () => void;
  readonly cancelEdit: () => void;
  /** 归点笔刷开关（与权重坞同一 `weight.toggle()`）；测试区分"未激活不走 0.12 压暗 / 激活才压暗"。 */
  readonly weightToggle: () => void;
  /** 手绘笔刷当前参数（与画笔坞同源；`setBrush` 后需等一次渲染再读到新值）。 */
  readonly brush: () => PaintLabBrush;
  /** 改画笔颜色 / 粗细 / 浓度 / 橡皮档（与画笔坞同一 setter）；返回合并后的期望值。 */
  readonly setBrush: (next: { readonly color?: string; readonly width?: number; readonly alpha?: number; readonly eraser?: EraseMode }) => PaintLabBrush;
  /** 开关画笔（同工具条「手绘」/坞里画笔按钮）。 */
  readonly brushToggle: () => void;
  /**
   * 注入并直接落盘一批笔迹（不模拟鼠标；点坐标是**素材局部坐标**，与 `create` 同口径）。
   * 新建 / 追加判定与画笔坞「完成」完全同一条 `onBrushCommit` 链；返回落点部件 id，失败 = null。
   */
  readonly paintStrokes: (strokes: readonly PaintStrokeInput[], options?: PaintStrokeOptions) => Promise<string | null>;
  /** 单笔快捷入口（等价 `paintStrokes([{ points, ...options }], options)`）。 */
  readonly paintStroke: (points: readonly (readonly [number, number])[], options?: PaintStrokeOptions) => Promise<string | null>;
  /** 当前会话姿态增量表（复制一份；不写盘）。 */
  readonly pose: () => Readonly<Record<string, number>>;
  /** 整表设置姿态（值 = 骨增量度；一次 beginPose 压一步撤销），返回落表的值。 */
  readonly setPose: (next: Readonly<Record<string, number>>) => Readonly<Record<string, number>>;
  /** 复位姿态（压一步撤销），返回空表。 */
  readonly resetPose: () => Readonly<Record<string, number>>;
  /** 当前姿态下的世界骨段（与 `bones()` 同形；`bones()` 仍是静息态）。 */
  readonly posedBones: () => readonly PaintLabBone[];
  /** 当前 IK 链（无 = null）。 */
  readonly ik: () => PaintLabIk | null;
  /** 建 IK 链（缺省取选中骨；同坞里「设 IK 链」口径），返回是否落盘 / 落草稿。 */
  readonly setIk: (rootId?: string) => Promise<boolean>;
  /** 清 IK 链。 */
  readonly clearIk: () => Promise<boolean>;
  /** 开 / 关 IK，返回新开关；无 IK 链 = null。 */
  readonly toggleIk: () => Promise<boolean | null>;
  /** 用当前 IK 链把链尾解算到目标点（素材局部世界坐标，`posedBones` 同口径）；返回新姿态表。 */
  readonly ikSolve: (x: number, y: number) => Readonly<Record<string, number>> | null;
}

export function exposePaintLab(lab: PaintLab): void {
  if (env === undefined || env.DEV !== true) return;
  (window as unknown as { PAINTLAB?: PaintLab }).PAINTLAB = lab;
}

export function clearPaintLab(): void {
  if (env === undefined || env.DEV !== true) return;
  delete (window as unknown as { PAINTLAB?: PaintLab }).PAINTLAB;
}
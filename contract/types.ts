// B0a · 契约里的"每帧算的"那一半（arch-1.7 D2：data 进文件，view 不进文件）
//
// 文档类型（Project / Clip / Behavior / Prototype / Baseline）一律由 schema 推断，
// 这里只放不能从 JSON 推断的东西：brand 坐标、每帧中间产物、调试快照。

import type { ZodType } from 'zod';
import type { InspectorGroup } from './inspector.ts';
import type { CoreTrack } from './schema/clip-core.ts';

/** 世界坐标（像素无关）。与 Screen 不同型：anim 里 camRect 手算、屏幕与实例盒子混用，是同一类 bug 的温床。 */
export type World = Readonly<{ x: number; y: number }> & { readonly __world: unique symbol };

/** 世界坐标只有一个造法，省得每处 `as World`（B4 的换算会用别的入口）。 */
export const world = (x: number, y: number): World => ({ x, y }) as World;

/** 屏幕坐标（画布像素）。 */
export type Screen = Readonly<{ x: number; y: number }> & { readonly __screen: unique symbol };

/** 世界坐标矩形。存盘时由 schema 的 BoxSchema 校验，这里是它的只读视图。 */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type Secs = number;
/** 层级 id：'A' | 'A:cell:2' | 'A:head'（arch-1.7 D3）。 */
export type InstanceId = string;
export type ClipId = string;

/**
 * 素材（原型）拿到的快照：只读，改它不生效——想改就发动作（arch-1.7 D6）。
 *
 * 四个量各自只有一条来源，不许互相推：
 *   `at`        位置（position 组）。`appear` 的初值；`move` 改的是它。
 *   `structure` 结构量（structure 组）：现在只有"这根骨转多少度"。`pose:<骨>` 改的是它。
 *   `content`   内容量（content 组）：现在只有文字。`type` 改的是它——**不进 `spec`**，
 *               因为 `spec` 是"它是什么"（换它等于换实例），而逐字揭示是同一实例的时间过程。
 *   `spec`      构造参数（"它是什么"）。换它就是换一个实例。
 * `box` 是**派生快照**（`at` + 本地 measure 的偏移），只给命中与选中框用；
 * 它不是位置的真源——拿它反推位置会让"转一下骨"把实例挪走。
 */
export interface InstanceView {
  readonly id: InstanceId;
  /** 由 `appear.params.proto` 给：这一帧该用哪份素材。数据里没有实例表（B8 推论 1）。 */
  readonly proto: string;
  readonly at: World;
  readonly structure: Readonly<Record<string, number>>;
  /** 内容：空对象 = 用原型自己的文案。`{ text: '' }` = 明确画空（`type` 的第 0 帧）。 */
  readonly content: Readonly<{ readonly text?: string }>;
  readonly box: Box;
  /** 实例整体缩放（出生时 appear.params.scale，缺省 1）；围绕实例原点缩放。 */
  readonly scale?: number;
  /** 实例整体旋转（度，appear.params.rot，缺省 0）；围绕实例原点顺时针为正。 */
  readonly rot?: number;
  /** 未旋转的局部盒（已含 scale，相对实例原点）；只在 rot ≠ 0 时给出，给编辑器的 OBB / 拖拽使用。 */
  readonly localBox?: Box;
  readonly alpha: number;
  /** 注意力强度（attention 组）。`emphasize` 改的是它；视觉表现归 B6，B2 只保证数值进账本与 hash。 */
  readonly focus: number;
  /** 视差层（R5）：0 = 不跟镜头动，1 = 完全跟随。**不进 box、不进 z**，只在 world→screen 用。 */
  readonly depth: number;
  readonly z: number;
  readonly spec: Readonly<Record<string, unknown>>;
  /** 程序化素材的实例局部秒数（相对存在起点，确定性输入）。普通几何实例不读它。 */
  readonly time?: number;
  /** 程序化素材当前时刻的连续属性读数（已合并默认值；普通几何实例为空）。 */
  readonly props?: Readonly<Record<string, number>>;
  /** 离散边界状态（当前生效的动作块参数，如 select/clear 的目标）；普通实例为空。 */
  readonly state?: ActionParams;
}

/**
 * 画布的最小能力面（arch-1.7 D3 的 `draw(ctx, view)`）。
 *
 * 不直接写 `CanvasRenderingContext2D`：contract / runtime 的 tsconfig 是 `lib: ES2022`，
 * 没有 DOM。好处有两个：runtime 碰不到 `document`（环境纯度靠类型就挡住一半）；
 * 测试可以喂一个记录器，断言"画到哪、画多大"，不需要 happy-dom 的 canvas。
 */
export interface Raster {
  save(): void;
  restore(): void;
  translate(dx: number, dy: number): void;
  /** 弧度（画布坐标系，顺时针为正）。 */
  rotate(radians: number): void;
  scale(factor: number): void;
  /** 整层不透明度（0..1）。入场淡入靠它，不靠改每个 paint 的颜色。 */
  alpha(value: number): void;
  /** 填充矩形（当前坐标系），`radius` > 0 时四角圆角；只给程序化/文本/媒体用，几何实例走 `mesh`。 */
  rect(x: number, y: number, w: number, h: number, color: string, radius?: number): void;
  /** 把后续绘制裁切到圆内（当前坐标系；配合 save / restore 使用）；可选，记录器不实现且没触发时不受影响。 */
  clipCircle?(cx: number, cy: number, r: number): void;
  /** 把后续绘制裁切到矩形内（当前坐标系；配合 save / restore 使用）；可选，未实现时不裁切。 */
  clipRect?(x: number, y: number, w: number, h: number): void;
  /**
   * 填充/描一条 SVG path（当前坐标系）。
   * `lineWidth` 是当前坐标系单位（手绘笔迹等世界量）；`lineWidthPx` 是屏幕 CSS 像素线宽，
   * 由适配器按当前变换反算，不随世界/相机缩放放大（几何样式描边走这一条）。
   * `dash` 是当前坐标系单位的虚线节距 [实线, 间隔]；缺省/空数组 = 实线。
   */
  path(d: string, paint: { fill?: string; stroke?: string; lineWidth?: number; lineWidthPx?: number; dash?: readonly number[] }): void;
  /**
   * 几何实例的 mesh：点集 + 面（可带洞）+ 不闭合线。
   * 面按 `evenodd` 填充；`stroke` 有值才描边。`lineWidth` 是当前坐标系单位，
   * `lineWidthPx` 是屏幕 CSS 像素（样式描边；不受 world/cam/unit/实例缩放影响）。
   */
  mesh(
    points: readonly (readonly [number, number])[],
    faces: readonly { readonly loop: readonly number[]; readonly holes?: readonly (readonly number[])[] }[],
    wires: readonly (readonly [number, number])[],
    paint: { readonly fill?: string; readonly stroke?: string; readonly lineWidth?: number; readonly lineWidthPx?: number },
  ): void;
  /**
   * 静息表面纹理按三角网逐三角形变形：`restPoints` 是静息局部点，`destPoints` 是变形后的同拓扑点，
   * `triangles` 是同一套顶点索引；纹理由可选位图（`src` / `rect`）和有序手绘笔迹叠成静息贴图。
   * 可选：只有带 `texture` / 蒙皮手绘的几何走这条；记录器不实现且没触发时不受影响。
   */
  texturedMesh?(
    restPoints: readonly (readonly [number, number])[],
    destPoints: readonly (readonly [number, number])[],
    triangles: readonly (readonly [number, number, number])[],
    texture: TexturePaintSpec,
  ): void;
  /** 文本，垂直基线为字母中线；`x` 是锚点，按 `align` 对齐。 */
  text(text: string, x: number, y: number, opts: { align: TextAlign; font: string; color: string }): void;
  /**
   * 把 `draw` 画进一张隔离的临时层，再按当前变换 / 透明度合回主画布。
   * 给带橡皮挖洞（erase 笔）的手绘用：临时层里可以 `cutPath` 只擦自己这件的像素，
   * 不会把背景或后面的部件一起擦掉。渲染擦除掩码时必须同时实现 `isolate` 与 `cutPath`；
   * 没实现时运行时直接报错，不会静默丢掉挖洞。
   */
  isolate?(draw: (raster: Raster) => void): void;
  /** 在 `isolate` 的临时层里用 destination-out 擦掉一条圆头描边路径。 */
  cutPath?(d: string, lineWidth: number): void;
  /**
   * 量一段文字在给定字体下的宽度（当前坐标系单位）。
   *
   * 可选：浏览器适配器用 `ctx.measureText`；测试的记录器可以不给，调用方退回
   * “宽字符 1em / 窄字符 0.5em”的估算。文字排版必须走这一条，不能按字符数硬断。
   */
  measureText?(text: string, font: string): number;
}

export type TextAlign = 'left' | 'center' | 'right';

/** 纹理贴图里的一笔手绘（与 schema 的 `StrokeShape` 同形；contract 不依赖引擎私有 schema）。 */
export interface TextureStrokeOp {
  readonly color: string;
  readonly width: number;
  readonly alpha?: number;
  readonly erase?: true;
  readonly points: readonly (readonly [number, number])[];
}

/** 送给 `Raster.texturedMesh` 的静息纹理规格：位图矩形与手绘一起铺在 `bounds` 这个局部矩形里。 */
export interface TexturePaintSpec {
  /** 位图资产路径（工程内相对路径）；没贴图片时可省。 */
  readonly src?: string;
  /** 位图在静息局部坐标里铺到的矩形。 */
  readonly rect?: Box;
  /** 静息局部坐标里的有序手绘笔迹（含橡皮掩码）。 */
  readonly strokes?: readonly TextureStrokeOp[];
  /** 整张静息贴图覆盖的局部矩形（至少盖住 `rect` 和所有颜料笔迹）。 */
  readonly bounds: Box;
}

/** 程序化实例的一条连续属性声明（试点只收数值型；离散值留在 spec 或动作参数里）。 */
export interface PropertySpec {
  readonly id: string;
  readonly label: string;
  readonly group?: string;
  readonly type: 'number';
  /** 只有连续属性可进插值、拖拽绑定与动作包装；缺省 true。 */
  readonly continuous: boolean;
  readonly default: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly unit?: string;
  /** 是否在属性面板外显；缺省 true。 */
  readonly exposed: boolean;
  /** 是否允许面板 / 绑定写入；缺省 true。 */
  readonly writable: boolean;
}
export type PropertyDefs = Readonly<Record<string, PropertySpec>>;

/** 动作参数：离散目标（节点 id、卡片 id）或数值/文本，随动作块落盘，也作为边界状态传给 draw。 */
export type ActionParamValue = string | number | boolean;
export type ActionParams = Readonly<Record<string, ActionParamValue>>;

export interface ActionParamOption {
  readonly value: string;
  readonly label: string;
}

/** 动作参数声明：面板 / 剪辑区据此生成选择或输入控件；默认值必填。 */
export interface ActionParamSpec {
  readonly id: string;
  readonly label: string;
  readonly type: 'choice' | 'number' | 'text';
  readonly default: ActionParamValue;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly options?: readonly ActionParamOption[];
}

/** 指针事件的局部坐标：与 draw 同一坐标系（画布中心为原点，宽高是素材盒的 w/h）。 */
export interface PointerSpace {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface DragEventInput extends PointerSpace {
  readonly dx: number;
  readonly dy: number;
}

export interface WheelEventInput extends PointerSpace {
  readonly deltaY: number;
  readonly deltaX: number;
}

export type ClickEventInput = PointerSpace;

/** 事件时计算绑定的上下文：当前连续属性、素材盒与当前边界状态。 */
export interface BindingContext {
  readonly props: Readonly<Record<string, number>>;
  readonly box: Box;
  readonly state: ActionParams;
}

/** 事件时计算绑定返回：写哪些连续属性（绝对新值，平台校验并夹到声明范围）。 */
export type BindingPatch = Readonly<Record<string, number>>;

/** 点击当场命中后触发哪个动作、带什么参数；null = 这一下不触发动作。 */
export interface ClickResolution {
  readonly action: string;
  readonly params?: ActionParams;
}

/** 静态拖拽绑定：指针位移（px）乘 scale 后累加到属性；axis 决定读 dx 还是 dy（缺省 x）。 */
export interface DragPropBinding {
  readonly scale: number;
  readonly axis: 'x' | 'y';
  readonly min?: number;
  readonly max?: number;
}

export type PropertyBinding =
  | {
      readonly event: 'drag';
      readonly target: 'self';
      readonly props: Readonly<Record<string, DragPropBinding>>;
    }
  | {
      readonly event: 'drag';
      readonly target: 'self';
      /** 事件时当场计算：读当前 props 与指针 dx/dy，返回属性绝对新值。 */
      readonly apply: (event: DragEventInput, ctx: BindingContext) => BindingPatch;
    }
  | {
      readonly event: 'wheel';
      readonly target: 'self';
      /** 事件时当场计算：读滚轮增量与指针局部坐标（x/y 为画布中心原点的局部坐标），返回属性绝对新值。 */
      readonly apply: (event: WheelEventInput, ctx: BindingContext) => BindingPatch;
    }
  | {
      readonly event: 'click';
      readonly target: 'self';
      readonly action: string;
    }
  | {
      readonly event: 'click';
      readonly target: 'self';
      /** 事件时当场命中：按当前 props / 边界状态解析目标，返回要触发的动作与参数。 */
      readonly resolve: (event: ClickEventInput, ctx: BindingContext) => ClickResolution | null;
    };

/** 固有连续动作包装：`expr(t, base, params)` 在归一化进度 t∈[0,1] 上给出所有写入属性的值，平台负责采样烘焙。 */
export interface ActionWrap {
  readonly id: string;
  readonly label: string;
  readonly dur: number;
  readonly lockDur: boolean;
  /** 动作参数声明（缺省无参）；解析后的 params 随动作块落盘，并作为该时刻之后的边界状态。 */
  readonly params?: readonly ActionParamSpec[];
  readonly writes: readonly string[];
  readonly expr: (
    t: number,
    base: Readonly<Record<string, number>>,
    params: ActionParams,
  ) => Readonly<Record<string, number>>;
}

/** 一次动作烘焙的结果：按写入通道拆成普通关键帧轨道，时间从 0 开始（局部秒）。 */
export interface ActionBake {
  readonly actionId: string;
  readonly dur: number;
  readonly fps: number;
  /** 采样帧数（含首尾端点）。 */
  readonly frames: number;
  readonly tracks: Readonly<Record<string, CoreTrack>>;
}

/**
 * 素材（原型）的运行时形态：spec 是构造参数，properties / bindings / actions 是程序化实例的控制面。
 * 文档层叫 `Prototype`（proto.json），运行时叫 `Material`——两个名字分开。
 */
export interface Material {
  readonly kind: string;
  readonly spec: ZodType<Record<string, unknown>>;
  readonly properties: PropertyDefs;
  readonly bindings: readonly PropertyBinding[];
  readonly actions: readonly ActionWrap[];
  draw(raster: Raster, view: InstanceView): void;
  measure?(view: InstanceView): Box;
  /**
   * 检查器自述（旧版 spec 字段）：素材只交“我额外有哪些字段”，不返回 React/DOM，也不声明 channel。
   * 新程序化实例优先走 properties / actions；旧 inspect 字段保持兼容。
   */
  inspect?(view: InstanceView): readonly InspectorGroup[];
}


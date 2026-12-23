// 剪辑区里"实例"的生命周期操作 + 工程级输出参数（画幅 / fps）的编辑（纯函数，不碰 DOM / 文件）。
//
// 一条纪律：**实例 = 存在块 + 关键帧轨道**，没有独立的"动作块"列表。往片段里加素材 = 加一个
// 存在块（默认 2s、居中落在画幅里），关键帧从 0 开始自己长。
import type { ClipCore, ClipInstance, CoreCard, CoreText, CoreTransform } from '../../contract/schema/clip-core.ts';
import { instanceKindOf } from '../../contract/schema/instance-kind.ts';
import type { Project } from '../../contract/schema/project.ts';
import type { Prototype } from '../../contract/schema/prototype.ts';
import { measureFig } from '../../runtime/interpreters/fig.ts';
import { layerIdOf, layersOf, orderedPartsOf } from '../../runtime/interpreters/layers.ts';
import { SceneError } from '../store/dispatch.ts';
import { MIN_DUR } from '../app/core-edit.ts';
import { withNewFrontInstance } from './clip-lanes.ts';
import { clamp } from './clip-scale.ts';

/** 存在块的最短时长（秒）：定义在 core-edit（时间轴拖拽与面板输入共用一个下界），这里转出去给剪辑区组件用。 */
export { MIN_DUR };
/** 新加实例的默认存在时长（秒）。 */
export const DEFAULT_DUR = 2;

/** 时间统一保留 3 位小数（秒）。 */
export const roundT = (t: number): number => Math.round(t * 1000) / 1000;
/** 关键帧 / 拍点对齐用的 4 位小数舍入（剪辑区各文件共用这一份）。 */
export const round4 = (value: number): number => Math.round(value * 1e4) / 1e4;

/** 纯数据深拷贝（撤销快照 / CLIPLAB 读写共用）。 */
export const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** 错误 → 一句人话：SceneError 带上 issues 明细，其余取 message。 */
export const messageOf = (error: unknown): string => {
  if (error instanceof SceneError) {
    if (error.issues.length === 0) return error.message;
    return `${error.message}：${error.issues.map((issue) => `${issue.path} ${issue.message}`).join('；')}`;
  }
  return error instanceof Error ? error.message : String(error);
};

/** 加了空素材被拦下（给用户看的警告，不是未捕获异常）。 */
export class EmptyMaterialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmptyMaterialError';
  }
}

/**
 * 空素材判定：素材在工程里存在，但画不出任何东西。
 * - 没有任何部件（新建素材未画图形的空白起点）；
 * - 部件全部被隐藏 / 所在层全隐藏；
 * - 部件全部完全透明（部件 alpha 或层 opacity 为 0）。
 * 返回一句人话原因；能画返回 null。非 fig 引擎不在「空素材」口径里（它们由各自解释器负责）。
 */
export function emptyMaterialReason(proto: Prototype): string | null {
  if (proto.engine !== 'fig') return null;
  if (proto.parts.length === 0) return '没有任何部件';
  const visible = orderedPartsOf(proto);
  if (visible.length === 0) return '所有部件都被隐藏';
  const layerOpacity = new Map(layersOf(proto).map((layer) => [layer.id, layer.opacity ?? 1] as const));
  const hasPaint = visible.some((part) => {
    const alpha = (layerOpacity.get(layerIdOf(proto, part)) ?? 1) * (part.alpha ?? 1);
    return alpha > 0;
  });
  if (!hasPaint) return '所有部件都完全透明';
  return null;
}

export interface MaterialIssue {
  readonly kind: 'missing' | 'empty';
  readonly label: '素材丢失' | '空素材';
  readonly detail: string;
}

/**
 * 已有实例的素材健康状态：原型文件找不到了 = 素材丢失；原型还在但画不出东西 = 空素材。
 * 固有文字框 / 卡片不依赖原型文件，始终返回 null。
 */
export function materialIssueOf(instance: ClipInstance, proto: Prototype | undefined): MaterialIssue | null {
  if (instanceKindOf(instance) !== 'proto') return null;
  if (proto === undefined) {
    return {
      kind: 'missing',
      label: '素材丢失',
      detail: `工程里找不到原型「${instance.proto}」，素材文件可能已被删除。画布用占位框兜底，可选中后删掉这个实例。`,
    };
  }
  const empty = emptyMaterialReason(proto);
  if (empty !== null) {
    return {
      kind: 'empty',
      label: '空素材',
      detail: `素材「${proto.kind}」${empty}，画布上用占位框标记。请去绘画台补上图形，或删掉这个实例。`,
    };
  }
  return null;
}

/** 加入素材前统一拦截空素材，避免在剪辑里落一个看不见的空块。 */
export function assertAddableMaterial(proto: Prototype): void {
  const empty = emptyMaterialReason(proto);
  if (empty !== null) {
    throw new EmptyMaterialError(
      `空素材警告：素材「${proto.kind}」${empty}，已拦截加入；请先在绘画台给它补上图形。`,
    );
  }
}

/** 原型在静息姿态下的包围盒；非 fig 原型量不出来（返回 null，居中时按 0 处理）。 */
export function measureOf(proto: Prototype): { x: number; y: number; w: number; h: number } | null {
  return proto.engine === 'fig' ? measureFig(proto, {}) : null;
}

/** 原型静息包围盒中心（局部坐标）：placement 的 x/y 对准的就是这个点，rot/scale 也绕它。 */
export function centerOf(proto: Prototype): { x: number; y: number } {
  const box = measureOf(proto);
  if (box === null) return { x: 0, y: 0 };
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

/** 程序化素材在绘画区按 1920×1080 设计画幅保存默认 placement；换到别的输出画幅时只按比例换 x/y 像素。 */
const CODE_DESIGN_W = 1920;
const CODE_DESIGN_H = 1080;

function initialPlacementOf(proto: Prototype, project: Project): CoreTransform {
  const saved = proto.engine === 'code' ? proto.placement : undefined;
  if (saved === undefined) return { x: project.output.w / 2, y: project.output.h / 2, rot: 0, scale: 1 };
  return {
    x: (saved.x / CODE_DESIGN_W) * project.output.w,
    y: (saved.y / CODE_DESIGN_H) * project.output.h,
    rot: saved.rot,
    scale: saved.scale,
  };
}

/** 新实例 id：先试素材名本身，被占了就加序号（`card` → `card-2`）。 */
export function uniqueInstanceId(clip: ClipCore, kind: string): string {
  const taken = new Set(clip.instances.map((instance) => instance.id));
  if (!taken.has(kind)) return kind;
  for (let n = 2; ; n += 1) {
    const candidate = `${kind}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * 加一个实例：存在块从 `at` 开始，默认 2s；包围盒中心落在画幅中心（x/y = output/2）。
 *
 * `at` 太靠尾（剩下不到 2s）时把片段时长往后撑，而不是把存在块压到 0.1s——
 * "点添加，结果块短得看不见"比"片段变长"更像 bug。
 * 追加到 `instances` 数组末尾 = 新实例落在最前层。
 */
export function addInstanceOf(clip: ClipCore, proto: Prototype, project: Project, at: number): ClipCore {
  assertAddableMaterial(proto);
  // 从播放头开始，但不超过片尾；贴尾时把片段时长往后撑（见函数注释），不压块长。
  const start = roundT(clamp(at, 0, clip.duration));
  const dur = roundT(Math.max(MIN_DUR, DEFAULT_DUR));
  const duration = roundT(Math.max(clip.duration, start + dur));
  const instance: ClipInstance = {
    id: uniqueInstanceId(clip, proto.kind),
    proto: proto.kind,
    existence: { at: start, dur },
    placement: initialPlacementOf(proto, project),
  };
  return withNewFrontInstance({ ...clip, duration }, instance);
}

/**
 * 加一个剪辑区固有文字框：不依赖任何 prototype（proto 写空串，文字框数据放在 text 里）。
 *
 * 宽度按画幅给一个可读的默认值，高度只是下限，渲染时按内容自动拉高；居中加入当前片段。
 */
export function addTextInstance(clip: ClipCore, project: Project, at: number): ClipCore {
  const start = roundT(clamp(at, 0, clip.duration));
  const dur = roundT(Math.max(MIN_DUR, DEFAULT_DUR));
  const duration = roundT(Math.max(clip.duration, start + dur));
  const text: CoreText = {
    content: '文字',
    fontSize: Math.max(16, Math.round(project.output.h * 0.067)),
    color: '#ffffff',
    weight: 'normal',
    lineHeight: 1.25,
    align: 'center',
    vertical: 'middle',
    width: Math.max(160, Math.round(project.output.w * 0.34)),
    minHeight: Math.max(40, Math.round(project.output.h * 0.12)),
  };
  const instance: ClipInstance = {
    id: uniqueInstanceId(clip, 'text'),
    proto: '',
    text,
    existence: { at: start, dur },
    placement: { x: project.output.w / 2, y: project.output.h / 2, rot: 0, scale: 1 },
  };
  return withNewFrontInstance({ ...clip, duration }, instance);
}

/**
 * 加一个剪辑区固有卡片（proto 写空串，卡片几何与外观放在 card 里）。
 *
 * 默认按画幅给一个讲解视频常用的横向卡片尺寸；宽高独立，加入后用右侧面板或画布四角自由拉伸。
 */
export function addCardInstance(clip: ClipCore, project: Project, at: number): ClipCore {
  const start = roundT(clamp(at, 0, clip.duration));
  const dur = roundT(Math.max(MIN_DUR, DEFAULT_DUR));
  const duration = roundT(Math.max(clip.duration, start + dur));
  const card: CoreCard = {
    width: Math.max(120, Math.round(project.output.w * 0.42)),
    height: Math.max(80, Math.round(project.output.h * 0.26)),
    radius: Math.max(8, Math.round(Math.min(project.output.w, project.output.h) * 0.022)),
    fill: '#24364c',
    borderWidth: 2,
    borderColor: '#5c84a9',
  };
  const instance: ClipInstance = {
    id: uniqueInstanceId(clip, 'card'),
    proto: '',
    card,
    existence: { at: start, dur },
    placement: { x: project.output.w / 2, y: project.output.h / 2, rot: 0, scale: 1 },
  };
  return withNewFrontInstance({ ...clip, duration }, instance);
}

export function removeInstance(clip: ClipCore, instanceId: string): ClipCore {
  return { ...clip, instances: clip.instances.filter((instance) => instance.id !== instanceId) };
}

/** 空片段（新建片段 / 工程里还没有剪辑文档时用）。 */
export function emptyClipOf(id: string, duration = 5): ClipCore {
  return { id, duration, exit: { kind: 'cut' }, instances: [] };
}

/** 片段 id 在工程里唯一化（`intro` 被占了就 `intro-2`）；同时给出文件路径。 */
export function newClipEntry(project: Project): { id: string; file: string } {
  const taken = new Set(project.clips.map((entry) => entry.clip));
  let id = 'intro';
  for (let n = 2; taken.has(id); n += 1) id = `intro-${n}`;
  return { id, file: `clips/${id}.json` };
}

/** 工程级编辑被拒（画幅 / fps 不合法）。与 `CoreEditError` 一样，是"给用户看的原因"而不是 bug。 */
export class ProjectEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectEditError';
  }
}

/**
 * 改输出画幅（`project.output`，单位像素）：取整、必须 > 0；`framing.aspect` 跟着同步成新的宽高比。
 *
 * 只改"片子多大"：实例坐标是世界像素，落在画幅里的位置由作者排，画幅变了不自动挪实例。
 */
export function patchProjectOutput(project: Project, w: number, h: number): Project {
  if (!Number.isFinite(w) || !Number.isFinite(h)) throw new ProjectEditError(`画幅必须是有限数（收到 ${w}×${h}）`);
  const width = Math.round(w);
  const height = Math.round(h);
  if (width < 1 || height < 1) throw new ProjectEditError(`画幅必须大于 0（收到 ${width}×${height}）`);
  return {
    ...project,
    output: { w: width, h: height },
    framing: { ...project.framing, aspect: width / height },
  };
}

/** 改输出帧率（整数，1–240 帧/秒）。 */
export function patchProjectFps(project: Project, fps: number): Project {
  if (!Number.isFinite(fps)) throw new ProjectEditError(`fps 必须是有限数（收到 ${fps}）`);
  const value = Math.round(fps);
  if (value < 1 || value > 240) throw new ProjectEditError(`fps 必须是 1–240 的整数（收到 ${fps}）`);
  return { ...project, fps: value };
}
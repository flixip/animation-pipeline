// 程序化素材（engine:'code'）在剪辑区的共用小工具：
//   - 量包围盒（measure）——命中 / 选中框 / 适配实例都用它；
//   - 组装 Material.draw 需要的 InstanceView（局部秒 time、实例 spec、基础变换、alpha）；
//   - 取素材自述的检查器字段（inspect）。
//
// 平台完全不知道素材内部是什么（3D 方块、粒子、图表…），只认 Material 契约。
import type { ClipInstance } from '../../contract/schema/clip-core.ts';
import type { ActionParams, Box, InstanceView, Material, Raster } from '../../contract/types.ts';
import { world } from '../../contract/types.ts';

/** 没写 measure 的 code 素材默认给的局部布局盒（200×200）。 */
export const DEFAULT_CODE_BOX: Box = { x: 0, y: 0, w: 200, h: 200 };

export interface CodeViewOptions {
  readonly box?: Box;
  readonly at?: { readonly x: number; readonly y: number };
  readonly scale?: number;
  readonly rot?: number;
  readonly alpha?: number;
  readonly time?: number;
  readonly props?: Readonly<Record<string, number>>;
  readonly state?: ActionParams;
}

export function codeViewOf(
  instance: ClipInstance,
  protoKind: string,
  options: CodeViewOptions = {},
): InstanceView {
  const box = options.box ?? DEFAULT_CODE_BOX;
  const at = options.at ?? { x: 0, y: 0 };
  return {
    id: instance.id,
    proto: protoKind,
    at: world(at.x, at.y),
    structure: {},
    content: {},
    box,
    scale: options.scale ?? 1,
    rot: options.rot ?? 0,
    alpha: options.alpha ?? 1,
    focus: 0,
    depth: 1,
    z: 0,
    spec: instance.spec ?? {},
    time: options.time ?? 0,
    props: options.props ?? instance.props ?? {},
    state: options.state ?? {},
  };
}

/** 量一个程序化素材实例的局部包围盒；素材没加载 / measure 抛错返回 null。 */
export function measureCodeMaterial(material: Material, instance: ClipInstance): Box | null {
  try {
    const view = codeViewOf(instance, material.kind, { scale: 1 });
    return material.measure === undefined ? DEFAULT_CODE_BOX : material.measure(view);
  } catch {
    return null;
  }
}

/** 把一个程序化素材实例画到剪辑画布上（at 为局部原点在屏幕上的位置，scale 已含视图缩放）。 */
export function drawCodeMaterial(
  raster: Raster,
  material: Material,
  instance: ClipInstance,
  protoKind: string,
  box: Box,
  placement: {
    readonly at: { readonly x: number; readonly y: number };
    readonly scale: number;
    readonly rot: number;
    readonly alpha: number;
    readonly time: number;
    readonly props?: Readonly<Record<string, number>>;
    readonly state?: ActionParams;
  },
): void {
  const view = codeViewOf(instance, protoKind, { box, ...placement });
  raster.save();
  // 用独立图层承接 alpha（raster.alpha 是整层不透明度）；素材自己的 save/restore 正常配对。
  material.draw(raster, view);
  raster.restore();
}

export function inspectCodeMaterial(material: Material, instance: ClipInstance): ReturnType<NonNullable<Material['inspect']>> {
  if (material.inspect === undefined) return [];
  try {
    return material.inspect(codeViewOf(instance, material.kind));
  } catch {
    return [];
  }
}
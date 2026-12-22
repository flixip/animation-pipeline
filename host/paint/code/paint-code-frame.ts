// 画一帧程序化实例预览：按 Material.measure 算局部盒并把素材居中适配到画布。
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { InstanceView, Material } from '../../../contract/types.ts';
import { world } from '../../../contract/types.ts';
import { contextRaster } from '../../components/canvas/raster2d.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;
const EMPTY_BOX = { x: 0, y: 0, w: 400, h: 300 };

export function paintCodeFrame(
  canvas: HTMLCanvasElement,
  size: { readonly w: number; readonly h: number },
  proto: CodeProto,
  material: Material,
  props: Readonly<Record<string, number>>,
): void {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(size.w * dpr);
  canvas.height = Math.round(size.h * dpr);
  const ctx = canvas.getContext('2d');
  if (ctx === null) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#12151b';
  ctx.fillRect(0, 0, size.w, size.h);
  const base: InstanceView = {
    id: 'paint-code-preview',
    proto: proto.kind,
    at: world(0, 0),
    structure: {},
    content: {},
    box: EMPTY_BOX,
    scale: 1,
    rot: 0,
    alpha: 1,
    focus: 0,
    depth: 1,
    z: 0,
    spec: proto.spec ?? {},
    time: 0,
    props,
  };
  let box = EMPTY_BOX;
  try {
    box = material.measure === undefined ? EMPTY_BOX : material.measure(base);
  } catch {
    box = EMPTY_BOX;
  }
  const fit = Math.min((size.w * 0.72) / Math.max(1, box.w), (size.h * 0.72) / Math.max(1, box.h));
  const scale = Math.max(0.05, fit);
  const view: InstanceView = {
    ...base,
    box,
    localBox: box,
    scale,
    at: world(size.w / 2 - (box.x + box.w / 2) * scale, size.h / 2 - (box.y + box.h / 2) * scale),
  };
  try {
    material.draw(contextRaster(ctx, dpr), view);
  } catch {
    // 素材 draw 抛错时保留底，错误正文由右坞就近报。
  }
}
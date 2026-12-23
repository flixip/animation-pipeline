// 剪辑区实例绘制（编辑画布 ClipStage 与成片预览 ClipFilmStage 共用同一套画法）。
//
// 输入是一个实例数据 + 该帧姿态；顺序与 z 序由调用方决定（数组顺序 = 从后往前画）。
import type { ClipInstance, CoreCard, CoreText, CoreTransform } from '../../contract/schema/clip-core.ts';
import { intrinsicDataOf } from '../../contract/schema/instance-kind.ts';
import type { Prototype } from '../../contract/schema/prototype.ts';
import type { Material, Raster } from '../../contract/types.ts';
import { world } from '../../contract/types.ts';
import type { CoreInstanceState } from '../../runtime/core-eval.ts';
import { cardBoxOf, cardDashOf, cardFillOf, cardRadiusOf } from '../../runtime/core-card.ts';
import { drawFig } from '../../runtime/interpreters/fig.ts';
import { layoutCoreText, textFontOf } from '../../runtime/text-box.ts';
import { drawFormula, mathFontOf } from '../../runtime/math-tex.ts';
import { subtitleCenterInOutput, subtitleRectInOutput } from '../../runtime/subtitle.ts';
import { drawCodeMaterial, measureCodeMaterial } from './clip-material.ts';
import { emptyMaterialReason, centerOf } from './clip-ops.ts';
import { drawOrigin } from './clip-scale.ts';
import type { View } from './clip-scale.ts';

/** 素材丢失 / 空素材的占位框世界尺寸：没几何可量时用它兜底，保证画布上看得到。 */
export const PLACEHOLDER_W = 360;
export const PLACEHOLDER_H = 220;

/** 圆角矩形 SVG path（卡片填充 / 描边共用；半径夹到短边一半）。 */
const roundRectPath = (x: number, y: number, w: number, h: number, radius: number): string => {
  const r = Math.min(Math.max(radius, 0), w / 2, h / 2);
  const x1 = x + w;
  const y1 = y + h;
  if (!(r > 0)) return `M${x} ${y} H${x1} V${y1} H${x} Z`;
  return [
    `M${x + r} ${y}`,
    `H${x1 - r}`,
    `A${r} ${r} 0 0 1 ${x1} ${y + r}`,
    `V${y1 - r}`,
    `A${r} ${r} 0 0 1 ${x1 - r} ${y1}`,
    `H${x + r}`,
    `A${r} ${r} 0 0 1 ${x} ${y1 - r}`,
    `V${y + r}`,
    `A${r} ${r} 0 0 1 ${x + r} ${y}`,
    'Z',
  ].join(' ');
};

/** 宿主 canvas 文字测量（命中 / 适配 / 手柄 / 画布绘制共用同一套宽度，保证排版与框高一致）。 */
let measureCtx: CanvasRenderingContext2D | null | undefined;
const measureWithCanvas = (line: string, font: string): number | null => {
  if (measureCtx === undefined) {
    measureCtx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  }
  if (measureCtx === null) return null;
  measureCtx.font = font;
  return measureCtx.measureText(line).width;
};

export const layoutOfText = (text: CoreText): ReturnType<typeof layoutCoreText> => {
  if (measureWithCanvas('', textFontOf(text)) === null) return layoutCoreText(text);
  if (text.formula === true) {
    return layoutCoreText(text, (line, size) => measureWithCanvas(line, mathFontOf(size, text.weight === 'bold')) ?? 0);
  }
  return layoutCoreText(text, (line, size) => measureWithCanvas(line, textFontOf(text, size)) ?? 0);
};

export const drawTextBox = (
  raster: Raster,
  text: CoreText,
  state: { readonly base: CoreTransform; readonly alpha: number },
  view: View,
  fx: number,
  fy: number,
): void => {
  if (state.alpha <= 0) return;
  const geo = layoutOfText(text);
  raster.save();
  raster.translate(fx + state.base.x * view.scale, fy + state.base.y * view.scale);
  if (state.base.scale !== 1) raster.scale(state.base.scale * view.scale);
  else if (view.scale !== 1) raster.scale(view.scale);
  if (state.base.rot !== 0) raster.rotate((state.base.rot * Math.PI) / 180);
  raster.alpha(state.alpha);
  const { box, layout, font } = geo;
  if (text.formula === true && geo.formula !== undefined) {
    drawFormula(raster, geo.formula, box.x, box.y, text.color);
    raster.restore();
    return;
  }
  for (const line of layout.lines) {
    const x =
      text.align === 'left'
        ? box.x + line.x
        : text.align === 'right'
          ? box.x + line.x + line.width
          : box.x + line.x + line.width / 2;
    raster.text(line.text, x, box.y + line.y + layout.lineHeight / 2, {
      align: text.align,
      font,
      color: text.color,
    });
  }
  raster.restore();
};

/** 字幕屏幕框（输出画幅坐标 → 当前屏幕）：横向居中、底边距固定安全区；忽略实例 placement / motion。 */
export const subtitleScreenRectOf = (
  text: CoreText,
  view: View,
  outW: number,
  outH: number,
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } => {
  const geo = layoutOfText(text);
  const rect = subtitleRectInOutput(geo.box.w, geo.box.h, outW, outH);
  return {
    x: view.ox + rect.x * view.scale,
    y: view.oy + rect.y * view.scale,
    w: rect.w * view.scale,
    h: rect.h * view.scale,
  };
};

/**
 * 画字幕（屏幕 HUD 层）：只吃 state.alpha，位置固定在输出画幅底部安全区，不吃镜头 /
 * 实例 placement / 旋转 / 缩放 / 关键帧。`outputView` 把输出画幅坐标映射到画布。
 */
export const drawSubtitleBox = (
  raster: Raster,
  text: CoreText,
  state: { readonly alpha: number },
  outputView: View,
  outW: number,
  outH: number,
): void => {
  if (state.alpha <= 0) return;
  const geo = layoutOfText(text);
  const center = subtitleCenterInOutput(geo.box.w, geo.box.h, outW, outH);
  drawTextBox(
    raster,
    text,
    { base: { x: center.x, y: center.y, rot: 0, scale: 1 }, alpha: state.alpha },
    outputView,
    outputView.ox,
    outputView.oy,
  );
};

export const drawCard = (
  raster: Raster,
  card: CoreCard,
  state: { readonly base: CoreTransform; readonly alpha: number },
  view: View,
  fx: number,
  fy: number,
): void => {
  if (state.alpha <= 0) return;
  const box = cardBoxOf(card);
  const r = cardRadiusOf(card);
  raster.save();
  raster.translate(fx + state.base.x * view.scale, fy + state.base.y * view.scale);
  if (state.base.scale !== 1) raster.scale(state.base.scale * view.scale);
  else if (view.scale !== 1) raster.scale(view.scale);
  if (state.base.rot !== 0) raster.rotate((state.base.rot * Math.PI) / 180);
  raster.alpha(state.alpha);
  const fill = cardFillOf(card);
  const dash = cardDashOf(card);
  raster.path(roundRectPath(box.x, box.y, box.w, box.h, r), {
    ...(fill !== undefined ? { fill } : {}),
    ...(card.borderWidth > 0
      ? { stroke: card.borderColor, lineWidth: card.borderWidth, ...(dash !== undefined ? { dash } : {}) }
      : {}),
  });
  raster.restore();
};

/** 在实例位置画一个带原因的占位框（素材丢失 = 暗红，空素材 = 暗金）。 */
export const drawMaterialPlaceholder = (
  raster: Raster,
  state: { readonly base: CoreTransform; readonly alpha: number },
  view: View,
  fx: number,
  fy: number,
  label: string,
  protoKind: string,
  kind: 'missing' | 'empty',
): void => {
  if (state.alpha <= 0) return;
  const fill = kind === 'missing' ? '#2a1c1c' : '#2a2418';
  const stroke = kind === 'missing' ? '#c07a73' : '#b18b4b';
  const main = kind === 'missing' ? '#f0b8b4' : '#f0d09a';
  const sub = kind === 'missing' ? '#c7908b' : '#c4a875';
  raster.save();
  raster.translate(fx + state.base.x * view.scale, fy + state.base.y * view.scale);
  raster.scale(state.base.scale * view.scale);
  if (state.base.rot !== 0) raster.rotate((state.base.rot * Math.PI) / 180);
  raster.alpha(state.alpha);
  raster.path(roundRectPath(-PLACEHOLDER_W / 2, -PLACEHOLDER_H / 2, PLACEHOLDER_W, PLACEHOLDER_H, 18), {
    fill,
    stroke,
    lineWidthPx: 1.5,
  });
  raster.text(label, 0, -14, {
    align: 'center',
    font: '700 28px ui-sans-serif, system-ui, sans-serif',
    color: main,
  });
  raster.text(`原型：${protoKind}`, 0, 20, {
    align: 'center',
    font: '500 17px ui-sans-serif, system-ui, sans-serif',
    color: sub,
  });
  raster.restore();
};

export interface ClipLayer {
  readonly instance: ClipInstance;
  readonly state: CoreInstanceState;
}

export interface ClipLayerDrawContext {
  readonly prototypes: ReadonlyMap<string, Prototype>;
  readonly materials: ReadonlyMap<string, Material>;
  readonly materialErrors: ReadonlyMap<string, string>;
  readonly view: View;
  readonly fx: number;
  readonly fy: number;
}

/** 画一个实例层：固有卡片 / 文字、程序化素材、fig 原型或占位框。 */
export function drawClipLayer(raster: Raster, layer: ClipLayer, ctx: ClipLayerDrawContext): void {
  const { instance, state } = layer;
  const { view, fx, fy } = ctx;
  const intrinsic = intrinsicDataOf(instance);
  if (intrinsic?.kind === 'card') {
    drawCard(raster, intrinsic.data, state, view, fx, fy);
    return;
  }
  if (intrinsic?.kind === 'text') {
    drawTextBox(raster, intrinsic.data, state, view, fx, fy);
    return;
  }
  const proto = ctx.prototypes.get(state.proto);
  if (proto === undefined) {
    drawMaterialPlaceholder(raster, state, view, fx, fy, '素材丢失', state.proto, 'missing');
    return;
  }
  if (proto.engine === 'code') {
    const material = ctx.materials.get(proto.kind);
    if (material === undefined) {
      if (ctx.materialErrors.has(proto.kind)) {
        drawMaterialPlaceholder(raster, state, view, fx, fy, '素材出错', proto.kind, 'missing');
      }
      return;
    }
    const box = measureCodeMaterial(material, instance);
    if (box === null) {
      drawMaterialPlaceholder(raster, state, view, fx, fy, '素材出错', proto.kind, 'missing');
      return;
    }
    const center = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const origin = drawOrigin(state.base, center);
    drawCodeMaterial(raster, material, instance, proto.kind, box, {
      at: { x: fx + origin.x * view.scale, y: fy + origin.y * view.scale },
      scale: state.base.scale * view.scale,
      rot: state.base.rot,
      alpha: state.alpha,
      time: state.localT,
      props: state.props,
      state: state.state ?? {},
    });
    return;
  }
  if (proto.engine !== 'fig') return;
  if (emptyMaterialReason(proto) !== null) {
    drawMaterialPlaceholder(raster, state, view, fx, fy, '空素材', proto.kind, 'empty');
    return;
  }
  const origin = drawOrigin(state.base, centerOf(proto));
  drawFig(
    proto,
    state.pose,
    raster,
    world(fx + origin.x * view.scale, fy + origin.y * view.scale),
    undefined,
    { alphaOf: () => state.alpha },
    state.base.scale * view.scale,
    state.base.rot,
  );
}
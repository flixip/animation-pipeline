// 绘画区程序化实例的「对象状态」：非事件关联的基础变换（视窗 placement），保存到 proto.json 的 placement。
// 与剪辑区 ClipInstance.placement 同语义：x/y 是包围盒中心在 1920×1080 设计画幅里的位置。
export interface PaintCodeObjectState {
  readonly x: number;
  readonly y: number;
  readonly rot: number;
  readonly scale: number;
}

export const CODE_FRAME_W = 1920;
export const CODE_FRAME_H = 1080;

export const DEFAULT_CODE_OBJECT: PaintCodeObjectState = { x: 960, y: 540, rot: 0, scale: 1 };

export interface PaintObjectField {
  readonly id: keyof PaintCodeObjectState;
  readonly label: string;
  readonly step: number;
  readonly min: number;
  readonly max: number;
  readonly unit: string;
}

export const CODE_OBJECT_FIELDS: readonly PaintObjectField[] = [
  { id: 'x', label: '视窗 X', step: 10, min: -4000, max: 4000, unit: 'px' },
  { id: 'y', label: '视窗 Y', step: 10, min: -4000, max: 4000, unit: 'px' },
  { id: 'rot', label: '旋转', step: 1, min: -360, max: 360, unit: '°' },
  { id: 'scale', label: '缩放', step: 0.05, min: 0.05, max: 8, unit: '×' },
];

export function clampObjectField(field: PaintObjectField, value: number): number {
  if (!Number.isFinite(value)) return field.id === 'scale' ? 1 : 0;
  return Math.min(field.max, Math.max(field.min, value));
}
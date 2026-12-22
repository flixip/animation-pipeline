// 核心剪辑编辑操作的共用错误类型与数值校验（避免 core-edit / core-prop-edit / core-frames 互相 import 成环）。
export class CoreEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CoreEditError';
  }
}

/** 存在块的最短时长（秒）：比这更短，块在时间轴上就点不中、也拖不动。时间轴拖拽与面板输入共用这一个下界。 */
export const MIN_DUR = 0.1;
export const T_EPS = 1e-6;

export const round4 = (value: number): number => Math.round(value * 1e4) / 1e4;

export const finite = (value: number, name: string): number => {
  if (!Number.isFinite(value)) throw new CoreEditError(`${name} 必须是有限数（${value}）`);
  return value;
};
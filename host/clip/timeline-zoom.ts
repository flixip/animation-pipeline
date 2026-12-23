// 时间轴缩放锚点与滚动范围（纯函数）：不再逐次读 DOM rect，避免缩放时内容跳动。
export const TIMELINE_PAD_X = 10;

/**
 * 缩放后应写入的 scrollLeft（未夹取）：优先钉住指针下的时刻；没传指针时钉住可见播放头，
 * 播放头不可见则钉住视口中心。`pointer` 为相对滚动容器视口左缘的 px。
 */
export function zoomLeft(
  left: number,
  width: number,
  pps: number,
  next: number,
  duration: number,
  playhead: number,
  pointer?: number,
): number {
  if (!(pps > 0) || !(next > 0)) return Math.max(0, left);
  const head = TIMELINE_PAD_X + playhead * pps - left;
  const anchorX = pointer ?? (head >= 0 && head <= width ? head : width / 2);
  const time = Math.min(Math.max((left + anchorX - TIMELINE_PAD_X) / pps, 0), Math.max(duration, 0));
  return Math.max(0, TIMELINE_PAD_X + time * next - anchorX);
}

/** 内容宽 = 时长 × pps + 左右留白 + 额外元素宽；滚动位置夹在 [0, 总宽 - 视口宽]。 */
export function clampScrollLeft(
  target: number,
  duration: number,
  pps: number,
  viewportW: number,
  contentExtra = 0,
  padX = TIMELINE_PAD_X,
): number {
  const max = Math.max(0, duration * pps + padX * 2 + contentExtra - viewportW);
  return Math.min(Math.max(target, 0), max);
}
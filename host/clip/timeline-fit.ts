// 时间轴「适配」规则（片段内轴 / 主轴时间轨共用，纯函数）。
//
// 旧适配 = 把整段时长硬塞进视口宽（只按 duration 除）。长片 / 长 BGM 一来，短块会被压成
// 几像素的小条。新规则：先算「整段刚好放进视口」的 fitAll；再看块的平均像素宽度，
// 缩到平均块宽低于 FIT_MIN_BLOCK_PX 就不再缩，停在这个下限。
// 停住时时间轴从 t=0（左缘）起排，右边按当前缩放自然溢出、横向滚动。
// 音频轨不参与平均：一条几分钟的 BGM 会把平均值拉爆，反而保护不了短实例块 / 短片段块。
import { clamp } from './clip-scale.ts';

/** 适配时块平均宽度下限（px）：至少能看清块名（与主轴块显示时长的 72px 阈值一致）。 */
export const FIT_MIN_BLOCK_PX = 72;

export interface FitTimelineArgs {
  /** 可用视口宽（px，已扣左右内边距）。 */
  readonly viewportW: number;
  /** 要展开的总时长（秒）：片段内轴用 clip.duration，主轴用 max(片段总长, 主轨音频尾)。 */
  readonly duration: number;
  /** 参与平均的视觉块时长（秒）：实例块 / 片段块；不含音频块。 */
  readonly blockDurs: readonly number[];
  readonly minPps: number;
  readonly maxPps: number;
  /** 可覆盖最小块宽（默认 FIT_MIN_BLOCK_PX）。 */
  readonly minBlockPx?: number;
}

/** 尽量适配：整段放得下且块平均宽仍 ≥ 下限就适配全段；否则停在块可读的平均宽度下限。 */
export function fitTimelinePps({
  viewportW,
  duration,
  blockDurs,
  minPps,
  maxPps,
  minBlockPx = FIT_MIN_BLOCK_PX,
}: FitTimelineArgs): number {
  if (!(viewportW > 0) || !(duration > 0)) return minPps;
  const fitAll = clamp(viewportW / duration, minPps, maxPps);
  let sum = 0;
  let count = 0;
  for (const dur of blockDurs) {
    if (dur > 0) {
      sum += dur;
      count += 1;
    }
  }
  if (count === 0) return fitAll;
  const blockFloor = minBlockPx / (sum / count);
  return clamp(Math.max(fitAll, blockFloor), minPps, maxPps);
}
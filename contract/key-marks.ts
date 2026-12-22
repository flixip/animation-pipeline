// 时间轴「全局关键帧」标记：一帧 = 某一时刻实例的完整状态快照（基础 + 骨姿态 + 属性），
// 动作起止算普通帧，手动属性键也是普通帧；动作块内部 30fps 采样不单独成帧。
// 所以在全局关键帧行里，每个唯一时刻只有一颗完全相同的菱形，没有动作端点/属性键等特殊身份。
import type { ClipInstance } from './schema/clip-core.ts';
import { coreKeyTimes } from './core-motion.ts';

export interface GlobalKeyMark {
  /** 局部秒（相对存在起点）。 */
  readonly t: number;
}

/** 全局看，每个唯一帧时刻一颗菱形（升序去重）。 */
export function globalKeyMarks(instance: ClipInstance): GlobalKeyMark[] {
  return coreKeyTimes(instance).map((t) => ({ t }));
}
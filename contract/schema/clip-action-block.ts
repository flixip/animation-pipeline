// 程序化实例的动作块 schema：只是 propTracks 关键帧的**可视分组 / 拖拽手柄**，不是独立数据源。
// 真正的帧永远在 propTracks；块内 at/dur 只是分组范围，移动 / 调时长直接平移 / 缩放块内已有键。
import { z } from 'zod';
import { DurationSchema, SecsSchema } from './primitives.ts';

/**
 * 动作块（一次动作烘焙的分组记录）：`writes` 是这次动作覆盖的属性通道，键必须已经由烘焙写进 `propTracks`。
 * `at` / `dur` 是相对实例存在起点的局部秒；时间重叠的动作若写不同属性可以同时存在（各占一条动作带），
 * 写同一属性的重叠在 schema / 编辑层都拒绝。`lockDur` 只锁时长（拖右缘拉伸），不锁整块位移。
 * `base` 仅为兼容旧工程数据保留，新烘焙不再写，也不再参与拖动 / 调时长（不会用来源重烘覆盖手改关键帧）。
 */
export const CoreActionBlockSchema = z
  .object({
    id: z.string().min(1, '动作块 id 不能为空'),
    actionId: z.string().min(1, '动作 id 不能为空'),
    label: z.string().min(1, '动作块名称不能为空'),
    at: SecsSchema,
    dur: DurationSchema,
    lockDur: z.boolean().optional(),
    /** 解析后的动作参数（带参动作必有；无参动作不写）。同时作为该时刻之后的离散边界状态。 */
    params: z
      .record(z.string().min(1, '参数 id 不能为空'), z.union([z.string(), z.number().finite(), z.boolean()]))
      .optional(),
    writes: z.array(z.string().min(1, '属性 id 不能为空')).min(1, '动作块至少要写一个属性'),
    /** 旧数据兼容字段：不再读取，新数据不写。 */
    base: z.record(z.string().min(1, '属性 id 不能为空'), z.number().finite()).optional(),
  })
  .strict()
  .superRefine((block, ctx) => {
    const seen = new Set<string>();
    block.writes.forEach((prop, index) => {
      if (seen.has(prop)) {
        ctx.addIssue({ code: 'custom', path: ['writes', index], message: `动作块写入的属性 "${prop}" 重复` });
      }
      seen.add(prop);
    });
  });
export type CoreActionBlock = z.infer<typeof CoreActionBlockSchema>;
// 程序化实例的用户自定义动作包装（proto.json 的 customActions，arch-7 K8/K10）。
//
// 与 code.js 里的固有 actions 区分：这里存的是纯数据，不写源码；
// from / to 是明确的起止值，平台按 easing 求值并烘焙成普通关键帧。
import { z } from 'zod';

export const CustomActionEasingSchema = z.enum(['linear', 'inOut']);
export type CustomActionEasing = z.infer<typeof CustomActionEasingSchema>;

export const CustomActionKeySchema = z
  .object({
    t: z.number().finite().min(0, '关键帧时间不能为负'),
    v: z.number().finite(),
  })
  .strict();
export type CustomActionKey = z.infer<typeof CustomActionKeySchema>;

export const CustomActionTrackSchema = z
  .object({
    prop: z.string().min(1, '属性 id 不能为空'),
    /** 新式：包装即关键帧（局部秒，0..dur）。 */
    keys: z.array(CustomActionKeySchema).min(1, '属性轨道至少一个关键帧').optional(),
    /** 旧式 from → to：读取兼容，保存时转换成 keys。 */
    from: z.number().finite().optional(),
    to: z.number().finite().optional(),
  })
  .strict()
  .superRefine((track, ctx) => {
    const hasKeys = track.keys !== undefined;
    const hasRange = track.from !== undefined || track.to !== undefined;
    if (hasKeys && hasRange) {
      ctx.addIssue({ code: 'custom', path: ['keys'], message: '轨道要么写 keys，要么写 from/to，不能同时写' });
      return;
    }
    if (!hasKeys && (track.from === undefined || track.to === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['keys'], message: '轨道要写 keys，或同时写 from 与 to' });
      return;
    }
    if (track.keys !== undefined) {
      for (let i = 1; i < track.keys.length; i += 1) {
        const prev = track.keys[i - 1];
        const cur = track.keys[i];
        if (prev !== undefined && cur !== undefined && cur.t <= prev.t) {
          ctx.addIssue({ code: 'custom', path: ['keys', i, 't'], message: `关键帧时间必须严格递增：${cur.t} 没有大于前一帧 ${prev.t}` });
        }
      }
    }
  });

export const CustomActionSchema = z
  .object({
    id: z.string().min(1, '动作 id 不能为空'),
    label: z.string().min(1, '动作名称不能为空'),
    dur: z.number().finite().positive('dur 必须大于 0'),
    lockDur: z.boolean().default(false),
    easing: CustomActionEasingSchema.default('linear'),
    tracks: z.array(CustomActionTrackSchema).min(1, '动作至少要写一个属性轨道'),
  })
  .strict()
  .superRefine((action, ctx) => {
    const seen = new Set<string>();
    action.tracks.forEach((track, index) => {
      if (seen.has(track.prop)) {
        ctx.addIssue({ code: 'custom', path: ['tracks', index, 'prop'], message: `属性 "${track.prop}" 重复` });
      }
      seen.add(track.prop);
    });
  });

export const CustomActionsSchema = z.array(CustomActionSchema).superRefine((list, ctx) => {
  const seen = new Set<string>();
  list.forEach((action, index) => {
    if (seen.has(action.id)) {
      ctx.addIssue({ code: 'custom', path: [index, 'id'], message: `动作 id "${action.id}" 重复` });
    }
    seen.add(action.id);
  });
});

export type CustomActionTrack = z.infer<typeof CustomActionTrackSchema>;
export type CustomActionDef = z.infer<typeof CustomActionSchema>;
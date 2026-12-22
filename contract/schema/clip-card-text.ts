// 剪辑区固有文字框与卡片（不是 prototype / 绘画台素材）的 schema。
import { z } from 'zod';

/**
 * 剪辑区固有文字框（不是 prototype / 绘画台素材）：
 *   - 宽度限制换行；高度只是下限（minHeight），实际框高 = max(minHeight, 排版内容高)，自动包住文字；
 *   - 文字永不裁剪；字号是排版量，不随框宽高变化；
 *   - 对齐方式决定内容在框内的位置（内容少于框高时可见空余；方便以后给框加背景 / 描边）。
 */
export const CoreTextSchema = z
  .object({
    content: z.string(),
    fontSize: z.number().finite().positive('fontSize 必须大于 0').max(2000),
    color: z.string().min(1, '文字颜色不能为空'),
    weight: z.enum(['normal', 'bold']),
    lineHeight: z.number().finite().min(0.5).max(4),
    align: z.enum(['left', 'center', 'right']),
    vertical: z.enum(['top', 'middle', 'bottom']),
    width: z.number().finite().positive('文字框宽度必须大于 0').max(20000),
    minHeight: z.number().finite().nonnegative('文字框高度不能为负').max(20000),
    /** 字体预设（缺省 sans）；映射到 runtime/text-box.ts 的字体栈。 */
    fontFamily: z.enum(['sans', 'serif', 'kai', 'mono', 'latin']).optional(),
    /** true = content 按 LaTeX 子集公式排版（分数/上下标/根号/常用符号）；缺省 false 普通文字。 */
    formula: z.boolean().optional(),
    /** true = 字幕：固定在输出画幅底部安全区（屏幕 HUD，不吃镜头/placement/motion）；视频保留、PPT 剔除。 */
    subtitle: z.boolean().optional(),
  })
  .strict();
export type CoreText = z.infer<typeof CoreTextSchema>;

/**
 * 剪辑区固有卡片（不是 prototype / 绘画台素材）：讲解视频里随手用的矩形载体。
 *   - width / height 是卡片在实例局部坐标里的真实宽高（独立拉伸，不强制等比）；
 *   - radius 圆角（渲染时夹到 min(w,h)/2）；fill 填充色；borderWidth + borderColor 是描边；
 *   - fillOpacity 填充不透明度 0..1（缺省 1）：连续透明度，0 = 只留边线；可配虚线边线做重点标识框；
 *   - fillTransparent 是旧版布尔字段（缺省 false），仅用于兼容旧工程；存在 fillOpacity 时以 fillOpacity 为准；
 *   - borderStyle 缺省 solid；dashed = 虚线边线（虚线节距由渲染层按描边宽换算）；
 *   - 平移 / 旋转 / 等比缩放仍走实例 placement / motion，卡片只描述自身几何与外观。
 */
export const CoreCardSchema = z
  .object({
    width: z.number().finite().positive('卡片宽度必须大于 0').max(20000),
    height: z.number().finite().positive('卡片高度必须大于 0').max(20000),
    radius: z.number().finite().nonnegative('圆角不能为负').max(10000),
    fill: z.string().min(1, '填充色不能为空'),
    /** 填充不透明度 0..1；缺省 1 = 实心，0 = 只留边线，中间值做半透明/连续淡出淡入。 */
    fillOpacity: z.number().finite().min(0, '填充不透明度需在 0..1').max(1, '填充不透明度需在 0..1').optional(),
    /** @deprecated 旧版布尔透明开关；新写入用 fillOpacity，仅保留读取旧工程兼容。 */
    fillTransparent: z.boolean().optional(),
    borderWidth: z.number().finite().nonnegative('描边宽度不能为负').max(2000),
    borderColor: z.string().min(1, '描边颜色不能为空'),
    /** 缺省 solid = 实线描边；dashed = 虚线描边。 */
    borderStyle: z.enum(['solid', 'dashed']).optional(),
  })
  .strict();
export type CoreCard = z.infer<typeof CoreCardSchema>;
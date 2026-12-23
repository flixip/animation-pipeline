// B1 · 原型文档：按 engine 分联合（arch-1.6 H2 / H5；arch-2 E13）
//
// 旧口径（B0a）：{ kind, engine, spec, file? } 一个扁平的 spec。
// 那个形状装不下 fig 的骨与部件，于是"骨绑素材"从第一天就无处可落——
// 拿 arch-1.6 H2 的 FigProto 跑它，spec 缺失 + bones/parts/unit 全被判多余键。
// 口径变更见 change.log #008。
import { z } from 'zod';
import { RelPathSchema } from './primitives.ts';
import { FigProtoShape } from './fig.ts';
import { assertFig } from './fig-assert.ts';
import { CustomActionsSchema } from './custom-actions.ts';
import { CoreTransformSchema } from './clip-core.ts';

/**
 * 程序化原型（H5）：画法是一份工程里的脚本。
 *
 * `host` 的 `spec` 是**外部合成器的入参**，我们不解释它，所以只要求是纯数据表。
 * `code` 的 `spec` **必须是空的**：参数默认值写在 `code.js` 的 `spec` 里（H5 的导出形状），
 * proto.json 再写一份就是两个默认值——分不清谁赢的时候，两份一定漂。
 */
const CodeProtoShape = z
  .object({
    kind: z.string().min(1, 'kind 不能为空'),
    engine: z.literal('code'),
    /** 解释本原型的脚本，相对工程根。 */
    file: RelPathSchema,
    /** 默认值在 code.js 里（change.log #012）。 */
    spec: z.object({}).strict().default({}),
    /** 默认摆放（与 ClipInstance.placement 同语义：x/y 为 bbox 中心在 1920×1080 设计画幅里的位置）；缺省居中 960/540/0/1。 */
    placement: CoreTransformSchema.optional(),
    /** 用户在绘画区定义的动作包装（纯数据，不写 code.js）；缺省视为空表，不往旧 proto.json 补字段。 */
    customActions: CustomActionsSchema.optional(),
  })
  .strict();

const HostProtoShape = z
  .object({
    kind: z.string().min(1, 'kind 不能为空'),
    engine: z.literal('host'),
    /** 解释本原型的脚本，相对工程根。 */
    file: RelPathSchema,
    spec: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

/**
 * 判别键是 `engine`：'fig'（工程数据）/ 'code'（工程里的脚本）/ 'host'（外部合成器）。
 * 三条分支各自 strict，所以"engine 写 fig、字段却是 code 的"会被当成多余键拒掉，而不是静默通过。
 */
export const PrototypeSchema = z
  .discriminatedUnion('engine', [
    FigProtoShape,
    CodeProtoShape,
    HostProtoShape,
  ])
  .superRefine((proto, ctx) => {
    // 规则放在联合外层：每个分支只管自己的字段形状，跨字段的一致性只有一处。
    if (proto.engine === 'fig') assertFig(proto, ctx);
  });

export type Prototype = z.infer<typeof PrototypeSchema>;

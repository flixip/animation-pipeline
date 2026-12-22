// 剪辑区核心数据模型（实例 / 存在 / 关键帧）——最小、自洽，不带旧 behaviors 兼容包袱。
// 只回答三件事：有哪些实例（id + 原型 + 初布局）；每个实例活在哪一段（existence，clip 内绝对秒）；活着时姿态怎么变（motion 关键帧，时间相对存在起点）。
// 不在这一层：字幕、分组、素材私有动作、跨段 carry。片段级镜头 camera 独立挂末尾（clip 内绝对秒，不是实例局部秒）。
// 关键帧时间 t 是相对存在起点的局部秒数，范围 [0, existence.dur]；整体挪存在块时关键帧原样跟着走。
import { z } from 'zod';
import { clipAudioIssues, CoreAudioBlockSchema } from './audio.ts';
import { CoreActionBlockSchema } from './clip-action-block.ts';
import { CoreFrameLockSchema, frameLockIssues } from './clip-frame-lock.ts';
import { CoreCardSchema, CoreTextSchema } from './clip-card-text.ts';
import { DurationSchema, IdSchema, InstanceIdSchema, SecsSchema } from './primitives.ts';
export { CoreCardSchema, CoreTextSchema };
export type { CoreCard, CoreText } from './clip-card-text.ts';
/** 相邻两个关键帧之间的过渡：线性 / 缓入缓出 / 定格式保持。`ease` 写在段起点那一帧上。 */
export const CoreEaseSchema = z.enum(['linear', 'inOut', 'hold']);
export type CoreEase = z.infer<typeof CoreEaseSchema>;

/** 单条通道上的一个关键帧：`t` 局部秒，`v` 该通道的值，`ease` 决定到下一帧的过渡。 */
export const TrackKeySchema = z
  .object({
    t: SecsSchema,
    v: z.number().finite(),
    ease: CoreEaseSchema.optional(),
  })
  .strict();
export type TrackKey = z.infer<typeof TrackKeySchema>;

const trackSchema = z
  .array(TrackKeySchema)
  .min(1, '通道要么不写，写了至少一个关键帧')
  .superRefine((keys, ctx) => {
    for (let i = 1; i < keys.length; i += 1) {
      const prev = keys[i - 1];
      const cur = keys[i];
      if (prev === undefined || cur === undefined) continue;
      if (cur.t <= prev.t) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 't'],
          message: `关键帧时间必须严格递增：${cur.t} 没有大于前一帧 ${prev.t}`,
        });
      }
    }
  });
export type CoreTrack = z.infer<typeof trackSchema>;

/**
 * 基础变换（实例根节点）。所有实例都有这四路：位置 x/y、旋转 rot（度，屏幕 y 向下顺时针为正）、
 * 等比缩放 scale（> 0）。没有非等比缩放与错切——需要时另立通道，不往这里塞可选字段。
 *
 * **x / y 是实例包围盒中心在画幅坐标里的位置**（原点 = 画幅左上角，居中 = 960 / 540）。
 * rot / scale 都绕这个中心：世界点 = 中心 + R(rot) · scale · (原型局部点 − 原型静息包围盒中心)。
 * 不再存"原型 (0,0) 落到哪"——原型原点可能离几何几千像素，绕它转/缩会把实例甩出画幅。
 */
export const CoreTransformSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
    rot: z.number().finite(),
    scale: z.number().finite().positive('scale 必须大于 0'),
  })
  .strict();
export type CoreTransform = z.infer<typeof CoreTransformSchema>;

/** 存在块两端的透明度过渡；不给 opacity 时渐入按 0→1、渐出按当前→0。 */
export const CoreFadeSchema = z
  .object({
    dur: DurationSchema,
    opacity: z
      .tuple([z.number().min(0).max(1), z.number().min(0).max(1)])
      .optional(),
  })
  .strict();
export type CoreFade = z.infer<typeof CoreFadeSchema>;

/**
 * 实例的存在区间：clip 内绝对时间 `at` 出生，`dur` 秒后消失。渐入/渐出不能长过存在本身。
 *
 * `lane` 是存在块所在的时间轴轨道（0 = 最上面/最前层，越大越靠下）；同一条轨道上的多个存在块
 * 不允许时间重叠。缺省表示沿旧数据的「一实例一行」自动排轨，编辑/拖拽后会写实成显式 lane。
 */
export const CoreExistenceSchema = z
  .object({
    at: SecsSchema,
    dur: DurationSchema,
    lane: z.number().int().min(0).max(9999).optional(),
    enter: CoreFadeSchema.optional(),
    exit: CoreFadeSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    for (const side of ['enter', 'exit'] as const) {
      const fade = value[side];
      if (fade !== undefined && fade.dur > value.dur + 1e-9) {
        const label = side === 'enter' ? '渐入' : '渐出';
        ctx.addIssue({
          code: 'custom',
          path: [side, 'dur'],
          message: `${label}时长 ${fade.dur}s 超过了存在时长 ${value.dur}s`,
        });
      }
    }
    // 渐入与渐出不能重叠：同一时刻只能属于一段斜坡，否则"还没淡入完就开始淡出"。
    const enter = value.enter;
    const exit = value.exit;
    if (enter !== undefined && exit !== undefined && enter.dur + exit.dur > value.dur + 1e-9) {
      ctx.addIssue({
        code: 'custom',
        path: ['exit', 'dur'],
        message: `渐入 ${enter.dur}s + 渐出 ${exit.dur}s 超过了存在时长 ${value.dur}s：两段会重叠（还没淡入完就开始淡出）`,
      });
    }
  });
export type CoreExistence = z.infer<typeof CoreExistenceSchema>;

const baseTracksSchema = z
  .object({
    x: trackSchema.optional(),
    y: trackSchema.optional(),
    rot: trackSchema.optional(),
    scale: trackSchema.optional(),
  })
  .strict()
  .superRefine((base, ctx) => {
    base.scale?.forEach((key, i) => {
      if (!(key.v > 0)) {
        ctx.addIssue({ code: 'custom', path: ['scale', i, 'v'], message: 'scale 关键帧的值必须大于 0' });
      }
    });
  });

/**
 * 运动通道：基础变换四路 + 每根骨一条角度轨道（增量度，0 = 静息）。
 *
 * 为什么按通道存而不是每帧一整份快照：基础变换与骨变换、不同骨之间可以各自错峰，
 * 合成时互不覆盖；界面上同一时刻的多条通道关键帧仍可显示成一个整体菱形（由编辑层聚合）。
 */
export const CoreMotionSchema = z
  .object({
    base: baseTracksSchema.optional(),
    bones: z.record(z.string().min(1, '骨 id 不能为空'), trackSchema).optional(),
  })
  .strict();
export type CoreMotion = z.infer<typeof CoreMotionSchema>;

/** 静态骨姿态（实例级）：骨 id → 增量度（相对静息角，0 = 静息）。没有对应骨轨道的骨回落到这里。 */
export const CorePoseSchema = z.record(z.string().min(1, '骨 id 不能为空'), z.number().finite());
export type CorePose = z.infer<typeof CorePoseSchema>;

/** 程序化素材（engine:'code'）的实例级参数：键由素材声明的 spec 决定，值是纯数据；缺省键回落到素材默认值。 */
export const CoreSpecSchema = z.record(z.string(), z.unknown());
export type CoreSpec = z.infer<typeof CoreSpecSchema>;
const CorePropsSchema = z.record(z.string().min(1, '属性 id 不能为空'), z.number().finite()); // 连续属性基础值

/** 一个实例：身份 + 出生基础布局（placement）+ 静态骨姿态（pose）+ 存在区间 + 关键帧轨道 / 动作块。 */
export const ClipInstanceSchema = z
  .object({
    id: InstanceIdSchema,
    /** 绑定的原型 kind；固有实例写空串 '' 并在 text / card 里带自身数据（与 proto 互斥）。 */
    proto: z.string(),
    text: CoreTextSchema.optional(),
    card: CoreCardSchema.optional(),
    /** 程序化素材实例参数（engine:'code' 用）、连续属性基础值与局部秒轨道（缺省回落素材默认值）。 */
    spec: CoreSpecSchema.optional(),
    props: CorePropsSchema.optional(),
    propTracks: z.record(z.string().min(1, '属性 id 不能为空'), trackSchema).optional(),
    actionBlocks: z.array(CoreActionBlockSchema).optional(),
    /** 锁帧关系（成对帧间隔固定）；缺省 = 没有锁帧。 */
    frameLocks: z.array(CoreFrameLockSchema).optional(),
    existence: CoreExistenceSchema,
    placement: CoreTransformSchema,
    /** 没有关键帧时自由摆的骨角度；缺省 = 所有骨 0°。有骨轨道时以轨道为准。 */
    pose: CorePoseSchema.optional(),
    motion: CoreMotionSchema.optional(),
  })
  .strict()
  .superRefine((instance, ctx) => {
    const intrinsic = (instance.text !== undefined ? 1 : 0) + (instance.card !== undefined ? 1 : 0);
    if (intrinsic > 1) {
      ctx.addIssue({ code: 'custom', path: ['card'], message: '固有实例只能带一种自身数据：text 与 card 不能同时存在' });
    }
    if (intrinsic === 0 && instance.proto.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['proto'], message: 'proto 不能为空：实例必须绑定一个原型（或写 text / card 成为固有实例）' });
    }
    if (intrinsic > 0 && instance.proto !== '') {
      ctx.addIssue({ code: 'custom', path: ['proto'], message: '固有实例（文字框 / 卡片）不绑定原型：proto 必须是空串 ""' });
    }
    const dur = instance.existence.dur;
    const checkTrack = (keys: readonly TrackKey[] | undefined, path: readonly (string | number)[]): void => {
      keys?.forEach((key, i) => {
        if (key.t > dur + 1e-9) {
          ctx.addIssue({
            code: 'custom',
            path: [...path, i, 't'],
            message: `关键帧 t=${key.t}s 超出存在时长 ${dur}s：关键帧只能落在存在区间内`,
          });
        }
      });
    };
    const base = instance.motion?.base;
    checkTrack(base?.x, ['motion', 'base', 'x']);
    checkTrack(base?.y, ['motion', 'base', 'y']);
    checkTrack(base?.rot, ['motion', 'base', 'rot']);
    checkTrack(base?.scale, ['motion', 'base', 'scale']);
    if (instance.motion?.bones !== undefined) {
      for (const [bone, keys] of Object.entries(instance.motion.bones)) {
        checkTrack(keys, ['motion', 'bones', bone]);
      }
    }
    if (instance.propTracks !== undefined) {
      for (const [prop, keys] of Object.entries(instance.propTracks)) {
        checkTrack(keys, ['propTracks', prop]);
      }
    }
    for (const issue of frameLockIssues(instance.frameLocks, dur)) {
      ctx.addIssue({
        code: 'custom',
        path: ['frameLocks', issue.index, issue.field],
        message: issue.message,
      });
    }
    if (instance.actionBlocks !== undefined) {
      const actionBlocks = instance.actionBlocks;
      const seenBlocks = new Map<string, number>();
      actionBlocks.forEach((block, index) => {
        const first = seenBlocks.get(block.id);
        if (first !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['actionBlocks', index, 'id'],
            message: `动作块 id "${block.id}" 重复：与 actionBlocks[${first}] 相同`,
          });
        } else {
          seenBlocks.set(block.id, index);
        }
        const blockEnd = block.at + block.dur;
        if (blockEnd > dur + 1e-9) {
          ctx.addIssue({
            code: 'custom',
            path: ['actionBlocks', index, 'dur'],
            message: `动作块「${block.label}」到 ${blockEnd}s，超出存在时长 ${dur}s：动作块只能落在存在区间内`,
          });
        }
        for (let prev = 0; prev < index; prev += 1) {
          const other = actionBlocks[prev];
          if (other === undefined) continue;
          const shared = block.writes.filter((prop) => other.writes.includes(prop));
          if (shared.length === 0) continue;
          if (block.at < other.at + other.dur - 1e-9 && other.at < blockEnd - 1e-9) {
            ctx.addIssue({
              code: 'custom',
              path: ['actionBlocks', index, 'at'],
              message: `动作块「${block.label}」在 ${block.at}–${blockEnd}s 与「${other.label}」同时写 ${shared.join('/')}：同属性互斥，错开时间或换属性`,
            });
          }
        }
      });
    }
  });
export type ClipInstance = z.infer<typeof ClipInstanceSchema>;

/**
 * 入口转场：从上一段切进本段时怎么过。挂在**后一段**（跟 clip 文件走、自包含）；
 * 主轴在两块之间的接缝槽里画标记。`crossfade` = 交叉叠化，`dip` = 压暗过场，
 * `morph` = PPT 平滑转场（按 id + 同类型匹配两段实例，基础变换与固有属性平滑插值），
 * `reveal` = 圆形揭示 / 主题切换（旧段画面留在下面，新段背景与实例从右上角扩张的圆里揭开，
 * 圆内同 id 同类型实例继续复用 morph 插值）。
 *
 * 转场占用本段开头 `dur` 秒：0s 取上一段末帧，`dur` 秒处落到本段该时刻真帧。
 */
export const CoreTransitionSchema = z
  .object({
    kind: z.enum(['crossfade', 'dip', 'morph', 'reveal']),
    dur: DurationSchema,
  })
  .strict();
export type CoreTransition = z.infer<typeof CoreTransitionSchema>;

/**
 * 镜头关键帧（clip 级，时刻是 clip 内绝对秒）：在 t 这一刻把成片镜头对准世界坐标 (cx, cy)，
 * 以 zoom 倍取景（zoom = 1 时正好看到整个输出画幅，2 时看到画幅的一半宽高）。
 *
 * 镜头是**片段自己的轨道**，不挂在任一实例上：它可以在全画布上从一个块摇到另一个块，
 * 不依赖某个实例是否存在。相邻两帧按起点帧的 ease 逐通道插值；首帧之前 / 末帧之后保持端点值。
 */
export const CoreCameraKeySchema = z
  .object({
    t: SecsSchema,
    cx: z.number().finite(),
    cy: z.number().finite(),
    zoom: z.number().finite().positive('镜头 zoom 必须大于 0').max(120),
    ease: CoreEaseSchema.optional(),
  })
  .strict();
export type CoreCameraKey = z.infer<typeof CoreCameraKeySchema>;

/** 镜头轨道：静态机位 (cx/cy/zoom) + 可选关键帧；没有关键帧时整段停在静态机位。 */
export const CoreCameraSchema = z
  .object({
    cx: z.number().finite(),
    cy: z.number().finite(),
    zoom: z.number().finite().positive('镜头 zoom 必须大于 0').max(120),
    keys: z
      .array(CoreCameraKeySchema)
      .superRefine((keys, ctx) => {
        for (let i = 1; i < keys.length; i += 1) {
          const prev = keys[i - 1];
          const cur = keys[i];
          if (prev === undefined || cur === undefined) continue;
          if (cur.t <= prev.t) {
            ctx.addIssue({
              code: 'custom',
              path: [i, 't'],
              message: `镜头关键帧时间必须严格递增：${cur.t} 没有大于前一帧 ${prev.t}`,
            });
          }
        }
      })
      .optional(),
  })
  .strict();
export type CoreCamera = z.infer<typeof CoreCameraSchema>;

/**
 * 剪辑片段核心：id + 时长 + 可选片段背景 + 入口转场 + 出口缝 + 实例列表 + 可选镜头轨道。
 *
 * 实例只属于本段（没有 entry/carry）；需要跨段延续时由更高一层决定怎么合并，
 * 不在核心模型里放第二份“实例是否还在”的账。
 *
 * `instances` 的顺序 = 图层层级 z：**下标 0 是最后层（先画），越靠后越在前**；
 * 时间轴行从上到下 = 从最前层到最后层（第一行盖在别人上面）。
 */
export const ClipCoreSchema = z
  .object({
    id: IdSchema,
    duration: DurationSchema,
    /** 片段画布背景色覆盖（CSS 颜色）；缺省回落到 project.background。 */
    background: z.string().min(1, '片段背景色不能为空').optional(),
    transitionIn: CoreTransitionSchema.optional(),
    exit: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('cut') }).strict(),
      z.object({ kind: z.literal('fade'), dur: DurationSchema }).strict(),
    ]),
    instances: z.array(ClipInstanceSchema),
    /** 子轨音频块（片段内配音等）；时间用 clip 内绝对秒，与视觉实例完全分开。 */
    audio: z.array(CoreAudioBlockSchema).optional(),
    /** 片段级镜头轨道；缺省 = 整段看完整画幅（等价于 cx=w/2, cy=h/2, zoom=1）。 */
    camera: CoreCameraSchema.optional(),
  })
  .strict()
  .superRefine((clip, ctx) => {
    clip.camera?.keys?.forEach((key, i) => {
      if (key.t > clip.duration + 1e-9) {
        ctx.addIssue({
          code: 'custom',
          path: ['camera', 'keys', i, 't'],
          message: `镜头关键帧 t=${key.t}s 超出片段时长 ${clip.duration}s`,
        });
      }
    });
    const seen = new Map<string, number>();
    clip.instances.forEach((instance, i) => {
      const first = seen.get(instance.id);
      if (first !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['instances', i, 'id'],
          message: `实例 id "${instance.id}" 重复：与 instances[${first}] 相同`,
        });
      } else {
        seen.set(instance.id, i);
      }
      const end = instance.existence.at + instance.existence.dur;
      if (end > clip.duration + 1e-9) {
        ctx.addIssue({
          code: 'custom',
          path: ['instances', i, 'existence', 'dur'],
          message: `实例 "${instance.id}" 活到 ${end}s，超出片段时长 ${clip.duration}s`,
        });
      }
    });
    for (const issue of clipAudioIssues(clip.audio ?? [], clip.duration)) {
      ctx.addIssue({ code: 'custom', path: ['audio', issue.index, issue.field], message: issue.message });
    }
    if (clip.exit.kind === 'fade' && clip.exit.dur > clip.duration + 1e-9) {
      ctx.addIssue({
        code: 'custom',
        path: ['exit', 'dur'],
        message: `出口渐出 ${clip.exit.dur}s 超过片段时长 ${clip.duration}s`,
      });
    }
    if (clip.transitionIn !== undefined && clip.transitionIn.dur > clip.duration + 1e-9) {
      ctx.addIssue({
        code: 'custom',
        path: ['transitionIn', 'dur'],
        message: `入口转场 ${clip.transitionIn.dur}s 超过片段时长 ${clip.duration}s`,
      });
    }
  });
export type ClipCore = z.infer<typeof ClipCoreSchema>;
// B0a · Project（全字段见 arch-2 E13）
//
// 这里没有 instances：实例在文件里只是 Behavior.id 这个字符串，加一份 Instance 文档
// 等于给可丢弃缓存发权威证书（arch-2 E13 / arch-1 B8 推论 1）。
//
// B0 时这里也没有落点表，理由是"编排需要的是落点，不是实例表"。B2 补上了它，
// 但补的是**纯坐标常量表**（`marks: {id,x,y}`），不是实例：落点不引用任何实例、不随实例移动，
// 改它只影响"下一帧算在哪"，与账本无关。口径变更见 change.log #019 / #043。
import { z } from 'zod';
import { SCHEMA_VERSION } from '../version.ts';
import { CoreAudioBlockSchema } from './audio.ts';
import { IdSchema, RelPathSchema, SecsSchema } from './primitives.ts';

/** 拍子表（arch-2 E11）：整部片一份，不进 clip；渲染器根本不知道有它。 */
export const BeatMapSchema = z.object({
  bpm: z.number().finite().positive().optional(),
  beats: z.array(
    z.object({
      at: SecsSchema,
      intent: z.enum(['gap', 'conclusion', 'contrast']).optional(),
      note: z.string().optional(),
      /** true = 循环拍点：普通播放 / PPT 到此后在它到下一个拍点（同片段内）之间循环；逐拍播放可跳出。 */
      loop: z.boolean().optional(),
    }),
  ),
});

export type BeatMap = z.infer<typeof BeatMapSchema>;
export type BeatMarker = BeatMap['beats'][number];

/** 命名落点（R12）：`move i7 C4 20 -30` 里的 `C4`。世界坐标，不是屏幕坐标。 */
export const MarkSchema = z
  .object({
    id: z.string().min(1, '落点名不能为空'),
    x: z.number().finite(),
    y: z.number().finite(),
  })
  .strict();

export type Mark = z.infer<typeof MarkSchema>;

/**
 * 缺省落点：8 列 × 4 行 = 32 个，跟 draw 一致（R12）。
 *
 * 不写进 `project.json` 是故意的：这是"编辑器的网格"，不是作者的数据。
 * 作者一旦真的按 C4 排了位置，导出时才有必要把它落到文件里（B3 的 op 决定）。
 *
 * 名字用 `mark` 不用 `slot`：paint 的 `slot` 是图层分区（`body` / `hair.back` …），
 * 早已废弃（只写不读，`normalize.js` 还会删掉），同名会让下一个读代码的人先想错。
 */
export const DEFAULT_MARKS: readonly Mark[] = (() => {
  const columns = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'] as const;
  const rows = [1, 2, 3, 4] as const;
  const marks: Mark[] = [];
  for (let r = 0; r < rows.length; r += 1) {
    for (let c = 0; c < columns.length; c += 1) {
      marks.push({
        id: `${columns[c]}${rows[r]}`,
        x: -840 + c * 240,
        y: -405 + r * 270,
      });
    }
  }
  return marks;
})();

/**
 * 参考图（M3-09，照 draw `project.ref` 的**用途**，不复刻它的字段）：编辑用的底图，不进产物。
 *
 * `url` 是工程根相对路径（`media/ref/<hash>.<ext>`），不写绝对路径——工程整体搬走后仍能读。
 *
 * 为什么字段比 draw 少：draw 的世界单位是"头高"，它用 `bh`（头顶↔脚底像素）当"角色身高 = 1 单位"
 * 来做换算，于是只需要 `bh / cx / hip` 三个数。本工程的世界单位是**像素**（素材里的盒就是像素，
 * `unit` 全是 1），照抄那三个数换出来的图只有一两个像素大。这里把换算结果**直接存下来**：
 * `world = (imagePx - (x0, y0)) * scale`，两字段都看得懂、也都验得出来。
 * 定标时 `scale = 素材包围盒高 / bh`，落点让"中线对齐素材中线、脚底对齐素材底边"——这是它在像素
 * 世界里的同一件事（draw 对齐的是世界原点与地面 y=0）。
 */
export const RefSchema = z
  .object({
    url: RelPathSchema,
    name: z.string().optional(),
    /** 定标过才用 `scale / x0 / y0`；没定标时画布按视口 86% 居中预览（draw `refFitRect`）。 */
    calibrated: z.boolean(),
    /** 世界像素 / 图像像素。 */
    scale: z.number().finite().positive(),
    /** 图像里映射到世界原点的那一点（图像像素）。 */
    x0: z.number().finite(),
    y0: z.number().finite(),
  })
  .strict();

export type ProjectRef = z.infer<typeof RefSchema>;

/** 剪辑区取景框（世界像素矩形；编辑器的取景辅助，不进产物、不影响渲染）。 */
export const CameraSchema = z
  .object({
    x: z.number().finite(),
    y: z.number().finite(),
    w: z.number().finite().positive(),
    h: z.number().finite().positive(),
  })
  .strict();

export type ProjectCamera = z.infer<typeof CameraSchema>;

/** `project.json` 没写 `fps` 时的缺省帧率（剪辑区面板、导出共用这一个数）。 */
export const DEFAULT_FPS = 30;

export const ProjectSchema = z
  .object({
    version: z.literal(SCHEMA_VERSION),
    id: IdSchema,
    title: z.string().min(1, 'title 不能为空'),
    /** 顺序即播放顺序；一部片可含多段，但只有一个片子（arch-2 E12.2 单片）。 */
    clips: z.array(z.object({ clip: IdSchema, file: RelPathSchema })),
    /** 输出像素，与视口无关（arch-3 F2）。 */
    output: z.object({
      w: z.number().int('w 必须是整数像素').positive(),
      h: z.number().int('h 必须是整数像素').positive(),
    }),
    /** 输出帧率（帧/秒）。缺省按 `DEFAULT_FPS`（30）算；只影响导出与时间网格，不改剪辑数据。 */
    fps: z.number().int('fps 必须是整数').min(1, 'fps 至少为 1').max(240, 'fps 最大 240').optional(),
    /** 取景宽高比与是否锁定（arch-3 F4）。放工程一级：换一段不改画幅。 */
    framing: z.object({ aspect: z.number().finite().positive(), lock: z.boolean() }),
    beats: BeatMapSchema.optional(),
    /** 主轨音频（一般 BGM）：at/dur 用全片全局秒，时间轴下方独立音频轨。覆盖到子 clip 时子轨不重复显示。 */
    mainAudio: z.array(CoreAudioBlockSchema).optional(),
    background: z.string().min(1).optional(),
    /** 命名落点；缺省用 `DEFAULT_MARKS`（32 个）。id 唯一由下面的 superRefine 判。 */
    marks: z.array(MarkSchema).optional(),
    /** 原型登记表：相对路径，顺序 = 面板顺序。磁盘扫描只用来报错，不做自动注册（arch-2 E13 第 4 条）。 */
    prototypes: z.array(RelPathSchema),
    /** 参考图（只在绘画台当底图，不进产物、不参与导出）。 */
    ref: RefSchema.optional(),
    /** 剪辑区取景框的位置与宽高（缺省 400×300 居中；在剪辑区拖动/改宽高时写回这里）。 */
    camera: CameraSchema.optional(),
    compile: z.object({ out: z.string().min(1) }).optional(),
  })
  .strict()
  .superRefine((project, ctx) => {
    const seen = new Set<string>();
    project.marks?.forEach((mark, i) => {
      if (seen.has(mark.id)) {
        ctx.addIssue({ code: 'custom', path: ['marks', i, 'id'], message: `落点名 "${mark.id}" 重复` });
      }
      seen.add(mark.id);
    });
    const seenAudio = new Set<string>();
    project.mainAudio?.forEach((block, i) => {
      if (seenAudio.has(block.id)) {
        ctx.addIssue({ code: 'custom', path: ['mainAudio', i, 'id'], message: `主轨音频 id "${block.id}" 重复` });
      }
      seenAudio.add(block.id);
    });
  });

export type Project = z.infer<typeof ProjectSchema>;

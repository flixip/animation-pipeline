// B0a · schema 汇出（arch-0 §七 / arch-2 E13）
//
// 2026-12-18 洗牌：剪辑区只保留最小核心模型（ClipCore / ClipInstance / 关键帧轨道 / 存在块），
// 旧的 flat behaviors / channels / legacy 迁移全部移除；绘画台与原型侧（Project / Prototype / fig）原样保留。
// 本文件是**纯转发**：只有 `export ... from`，没有 import、没有逻辑。
export { BeatMapSchema, ProjectSchema, RefSchema } from './project.ts';
export type { Project, ProjectRef } from './project.ts';
export {
  ClipCoreSchema,
  ClipInstanceSchema,
  CoreEaseSchema,
  CoreExistenceSchema,
  CoreFadeSchema,
  CoreMotionSchema,
  CoreTransformSchema,
  TrackKeySchema,
} from './clip-core.ts';
export type {
  ClipCore,
  ClipInstance,
  CoreEase,
  CoreExistence,
  CoreFade,
  CoreMotion,
  CoreTrack,
  CoreTransform,
  TrackKey,
} from './clip-core.ts';
export { PrototypeSchema } from './prototype.ts';
export type { Prototype } from './prototype.ts';
export { CustomActionEasingSchema, CustomActionSchema, CustomActionTrackSchema, CustomActionsSchema } from './custom-actions.ts';
export type { CustomActionDef, CustomActionEasing, CustomActionTrack } from './custom-actions.ts';
export type { Bone, FigProto, Paint, Part, Socket } from './fig.ts';
export { schemaForFile } from './for-file.ts';
export {
  BoxSchema,
  DurationSchema,
  IdSchema,
  InstanceIdSchema,
  RelPathSchema,
  SecsSchema,
} from './primitives.ts';
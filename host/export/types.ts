// 导出单 HTML 内嵌的数据载荷：window.__FILM_EXPORT__ 的形状（编译期写入，播放器只读）。
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import type { Prototype } from '../../contract/schema/prototype.ts';
import type { PptPagePlan } from '../../runtime/film-ppt.ts';

export type ExportPlayerKind = 'video' | 'ppt';

export interface ExportPayload {
  readonly kind: ExportPlayerKind;
  readonly project: Project;
  readonly clips: readonly ClipCore[];
  /** 与 project.prototypes 一一对应。 */
  readonly prototypes: readonly Prototype[];
  /** 相对路径（如 prototypes/cube3d/code.js）→ 源码文本。 */
  readonly codes: Readonly<Record<string, string>>;
  /** 相对路径（图片 media/a.png / 音频 media/audio/a.wav）→ data:...;base64,...。 */
  readonly assets: Readonly<Record<string, string>>;
  /** PPT 播放器页内拍点（与 clips 一一对应；视频播放器也顺带写入，便于调试）。 */
  readonly plans: readonly PptPagePlan[];
}

declare global {
  interface Window {
    __FILM_EXPORT__?: ExportPayload;
    __FILM_EXPORT_READY__?: boolean;
    __FILM_EXPORT_ERROR__?: string;
  }
}
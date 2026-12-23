// CLIPLAB 会话上下文类型（从 useClipLab.ts 抽出，避免 hook 文件超尺寸硬线）。
import type { ClipCore } from '../../../contract/schema/clip-core.ts';
import type { Project } from '../../../contract/schema/project.ts';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { Material } from '../../../contract/types.ts';
import type { CameraPending } from '../clip-camera.ts';
import type { PendingPose } from '../clip-pose.ts';
import type { WriterTarget } from '../../store/dispatch.ts';
import type { ClipSession } from '../useClip.ts';

export interface ClipLabContext {
  readonly project: Project;
  /** 成片总时长（秒）：按 BPM 生成拍点 / 加拍点校验范围用；未加载时为 0。 */
  readonly filmTotal: number;
  readonly prototypes: readonly Prototype[];
  /** 按 kind 缓存的已加载素材（code.js 解析后的契约 / 求值器），程序化实例工具用它校验属性与动作。 */
  readonly procMaterials: ReadonlyMap<string, Material>;
  readonly file: string | null;
  /** 当前 clip 在成片里的序号与全局起点秒数：自动补拍换算全局拍点用。 */
  readonly clipIndex: number;
  readonly clipStart: number;
  /** 全片 clip 文档缓存：searchClips（与左栏搜索同一核心）使用。 */
  readonly clipDocs: Readonly<Record<string, ClipCore>>;
  /** 搜索索引就绪度：loaded / total，供 state().clipIndex 报告给 agent。 */
  readonly clipIndexState: { readonly loaded: number; readonly total: number };
  readonly axis: 'main' | 'clip';
  readonly loading: boolean;
  readonly status: string;
  readonly error: string | null;
  readonly problem: string | null;
  readonly t: number;
  readonly filmT: number;
  readonly selectedAudio: { readonly scope: 'main' | 'clip'; readonly id: string } | null;
  readonly selectAudio: (scope: 'main' | 'clip', id: string | null) => void;
  readonly playing: boolean;
  readonly selectedId: string | null;
  readonly selectedBoneId: string | null;
  readonly selectedKey: number | null;
  readonly cameraSelected: boolean;
  readonly selectedCameraKey: number | null;
  readonly cameraFixed: boolean;
  readonly autoKey: boolean;
  readonly autoIk: boolean;
  readonly pending: PendingPose | null;
  readonly cameraPending: CameraPending | null;
  readonly session: ClipSession;
  readonly target: WriterTarget | null;
  readonly reloadScene?: () => Promise<void>;
  readonly setT: (t: number) => void;
  readonly setPlaying: (playing: boolean) => void;
  readonly setAxis: (axis: 'main' | 'clip') => void;
  readonly selectInstance: (id: string | null, fit?: boolean) => void;
  readonly selectCamera: () => void;
  readonly selectCameraKey: (key: number | null) => void;
  readonly setSelectedKey: (key: number | null) => void;
  readonly setSelectedBoneId: (id: string | null) => void;
  readonly setPending: (next: PendingPose | null) => void;
  readonly setCameraPending: (next: CameraPending | null) => void;
  readonly toggleAutoKey: (next: boolean) => void;
  readonly setAutoIk: (on: boolean) => void;
  readonly setClipPreview: (next: ClipCore | null) => void;
  readonly setProjectPreview: (next: Project | null) => void;
  readonly saveProject: (next: Project) => Promise<string>;
  /** 统一撤销（片段 + 拍点等工程编辑，按最后写盘顺序）；CLIPLAB.undo 走这里而不是裸 session.undo。 */
  readonly undo: () => Promise<{ ok: boolean; error?: string }>;
  readonly createClip: () => Promise<{ ok: true; file: string } | { ok: false; error: string }>;
  readonly enterClip: (file: string) => void;
  readonly setProblem: (message: string | null) => void;
}
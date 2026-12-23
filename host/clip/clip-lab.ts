// `window.CLIPLAB`：剪辑区的结构化控制面（dev only），照 `PAINTLAB` 的同一理念做。
//
// 为什么要有它：
//   脚本 / agent 用"描述要什么状态"的方式操作剪辑（按 id 加实例、在绝对秒打关键帧、给某段聚焦镜头），
//   不模拟鼠标、不猜画布像素；每次调用都走 UI 同一条编辑链 / 写盘链，并等真实落盘回执后返回。
//
// 边界：
//   - 只在 dev 挂（`import.meta.env.DEV`），生产构建不生效；
//   - 不是第二编辑器：所有计算复用 core-edit / clip-ops / clip-lanes / clip-camera / runtime；
//   - 写操作每次 = 一次提交 = 一步撤销（writer .bak）；失败不写半截状态；
//   - 读到的数据是契约原值（x/y 是画幅世界像素、关键帧 t 是局部秒、镜头帧 t 是 clip 绝对秒）。
import type { ClipCore, ClipInstance, CoreCard, CoreEase, CoreText, CoreTransform } from '../../contract/schema/clip-core.ts';
import type { BeatMap, Project } from '../../contract/schema/project.ts';
import type { CameraPose, CameraView } from '../../runtime/camera.ts';
import type { WorldBox } from './clip-scale.ts';
import type { MaterialIssue } from './clip-ops.ts';
import type { ClipSearchResult } from './clip-search.ts';
import type { AudioPatch } from './audio-base.ts';
import type {
  ClipLabProcAction,
  ClipLabProcActionOptions,
  ClipLabProcProperty,
  ClipLabProcSnapshot,
} from './lab/clip-lab-proc-types.ts';

export type {
  ClipLabProcAction,
  ClipLabProcActionOptions,
  ClipLabProcProperty,
  ClipLabProcSnapshot,
} from './lab/clip-lab-proc-types.ts';

/** 音频范围：'main' = project.mainAudio（全局秒）；'clip' = 当前 clip.audio（clip 内秒）。 */
export type ClipLabAudioScope = 'main' | 'clip';

export interface ClipLabAddAudioInput {
  /** 缺省跟当前轴：主轴='main'，片段内轴='clip'。 */
  readonly scope?: ClipLabAudioScope;
  /** 自定义音频块 id；缺省按 audio / audio-2 递增。 */
  readonly id?: string;
  /** 起点（scope='main' 全局秒；scope='clip' clip 内秒）；缺省当前播放头。 */
  readonly at?: number;
  /** 留空 src = 2s 空占位；带 src 时缺省扩到 sourceDur。 */
  readonly dur?: number;
  readonly src?: string;
  readonly sourceDur?: number;
  readonly srcOffset?: number;
  readonly volume?: number;
  readonly muted?: boolean;
  /** true：把起点对到该范围最近拍点（无拍点保持原 at）。 */
  readonly snapToBeat?: boolean;
}

export interface ClipLabAlignAudioOptions {
  /** 只对拍这些 id；缺省 = 该范围全部音频块。 */
  readonly ids?: readonly string[];
  /** 距最近拍点不超过这个秒数才对齐；缺省 0.5s。 */
  readonly tolerance?: number;
}

const env = (import.meta as unknown as { env?: { DEV?: boolean } }).env;

export type ClipLabMutation =
  | {
      readonly ok: true;
      readonly id?: string;
      /** 关键帧局部秒（相对实例存在起点），随 keyPose / pinPose / moveKey / resetPose / solveIk 返回。 */
      readonly keyT?: number;
      /** 关键帧局部秒（同 keyT 口径）。 */
      readonly localT?: number;
      /** solveIk 求得的新姿态表（骨 id → 增量度）。 */
      readonly pose?: Readonly<Record<string, number>>;
      readonly mode?: 'static' | 'key';
      readonly file?: string;
      readonly changed?: boolean;
      readonly t?: number;
      /** registerMaterial 成功后的素材 kind。 */
      readonly kind?: string;
      /** 音频操作的范围。 */
      readonly scope?: ClipLabAudioScope;
      /** 音频对拍移动的音频块数。 */
      readonly moved?: number;
    }
  | { readonly ok: false; readonly error: string };

export interface ClipLabState {
  readonly file: string | null;
  readonly clipId: string | null;
  readonly loading: boolean;
  readonly axis: 'main' | 'clip';
  readonly t: number;
  readonly duration: number;
  readonly playing: boolean;
  readonly status: string;
  readonly error: string | null;
  readonly problem: string | null;
  readonly selectedId: string | null;
  readonly selectedBoneId: string | null;
  /** UI 选中的关键帧：相对选中实例出生时刻的局部秒；没选 = null。 */
  readonly selectedKey: number | null;
  readonly cameraSelected: boolean;
  readonly selectedCameraKey: number | null;
  readonly cameraFixed: boolean;
  readonly autoKey: boolean;
  readonly autoIk: boolean;
  readonly pending: { readonly instanceId: string; readonly localT: number } | null;
  readonly cameraPending: { readonly t: number; readonly cx: number; readonly cy: number; readonly zoom: number } | null;
  readonly clips: readonly { readonly clip: string; readonly file: string }[];
  /** 全片 clip 文档搜索索引的就绪度：loaded === total 时实例名 / 文本检索才完整；片段名始终可搜。 */
  readonly clipIndex: { readonly loaded: number; readonly total: number };
  readonly project: {
    readonly id: string;
    readonly title: string;
    readonly output: { readonly w: number; readonly h: number };
    readonly fps: number;
    readonly prototypes: number;
  };
}

export interface ClipLabMaterial {
  readonly kind: string;
  readonly engine: string;
  readonly empty: boolean;
  readonly emptyReason: string | null;
  readonly bones: readonly string[];
}

export interface ClipLabInstanceSnapshot extends ClipInstance {
  /** 在 `clip.instances` 里的下标 = 图层 z 序（0 最后层，越大越靠前）。 */
  readonly z: number;
  /** 全部关键帧局部秒的升序并集。 */
  readonly keyTimes: readonly number[];
  readonly baseChannels: readonly string[];
  readonly boneChannels: readonly string[];
  readonly materialIssue: MaterialIssue | null;
  readonly selected: boolean;
}

export interface ClipLabTimelineBlock {
  readonly id: string;
  readonly z: number;
  readonly at: number;
  readonly dur: number;
  readonly end: number;
  readonly lane: number;
  readonly row: number;
  readonly keyTimes: readonly number[];
  readonly baseChannels: readonly string[];
  readonly boneChannels: readonly string[];
}

export interface ClipLabTimeline {
  readonly clipId: string;
  readonly duration: number;
  readonly t: number;
  readonly lanes: readonly {
    readonly row: number;
    readonly lane: number;
    readonly blocks: readonly ClipLabTimelineBlock[];
  }[];
  readonly camera: {
    readonly active: boolean;
    readonly hasKeys: boolean;
    readonly base: CameraPose;
    readonly current: CameraPose;
    readonly keys: readonly {
      readonly t: number;
      readonly cx: number;
      readonly cy: number;
      readonly zoom: number;
      readonly ease: CoreEase;
    }[];
    readonly selectedKey: number | null;
  };
}

export interface ClipLabFrameInstance {
  readonly id: string;
  readonly proto: string;
  readonly z: number;
  readonly base: CoreTransform;
  readonly pose: Readonly<Record<string, number>>;
  readonly alpha: number;
  /** 世界 AABB（画幅坐标像素）；缺原型 / 原型不可量尺寸时为 null。 */
  readonly worldBox: WorldBox | null;
  readonly materialIssue: MaterialIssue | null;
}

export type ClipLabFrame =
  | {
      readonly ok: true;
      readonly clipId: string;
      readonly t: number;
      readonly camera: CameraView;
      readonly instances: readonly ClipLabFrameInstance[];
    }
  | { readonly ok: false; readonly error: string };

export interface ClipLabAddInstanceInput {
  readonly proto: string;
  /** clip 内绝对秒；缺省 = 当前播放头。 */
  readonly at?: number;
  /** 存在时长（秒）；缺省 2s；超出片尾自动延后 clip.duration。 */
  readonly dur?: number;
  readonly placement?: Partial<CoreTransform>;
}

export interface ClipLabAddTextInput {
  readonly at?: number;
  readonly dur?: number;
  readonly text?: Partial<CoreText>;
  readonly placement?: Partial<CoreTransform>;
}

export interface ClipLabAddCardInput {
  readonly at?: number;
  readonly dur?: number;
  readonly card?: Partial<CoreCard>;
  readonly placement?: Partial<CoreTransform>;
}

export interface ClipLabBlockMove {
  readonly at?: number;
  readonly dur?: number;
  /** 目标轨道行下标（从上往下数，0 = 最前层）；同轨时间冲突会被拒绝。 */
  readonly row?: number;
}

export interface ClipLabPoseInput {
  readonly base?: Partial<CoreTransform>;
  readonly bones?: Readonly<Record<string, number>>;
}

export interface ClipLabExistencePatch {
  readonly at?: number;
  readonly dur?: number;
}

export interface ClipLab {
  // ── 只读快照 ────────────────────────────────────────────────────────────
  state(): ClipLabState;
  clip(): ClipCore | null;
  project(): Project;
  materials(): readonly ClipLabMaterial[];
  instances(): readonly ClipLabInstanceSnapshot[];
  timeline(): ClipLabTimeline;
  /** 求 clip 时刻 t（缺省当前播放头；超界夹在 [0,duration]）在场实例与机位。 */
  frame(t?: number): ClipLabFrame;
  /**
   * 按字符检索全片片段（与左栏搜索框共用 clip-search 核心）：大小写不敏感子串匹配
   * 片段名 / 片段 id / 实例 id / 原型名 / 实例文字内容；按命中来源排序，返回 file 供 openClip 快速锁定。
   * 同步读取当前索引；需要完整实例 / 文本结果时先等 state().clipIndex.loaded === total。
   */
  searchClips(query: string): readonly ClipSearchResult[];

  // ── 会话 / 选中 ────────────────────────────────────────────────────────
  seek(t: number): ClipLabMutation;
  selectInstance(id: string | null): ClipLabMutation;
  selectBone(id: string | null): ClipLabMutation;
  /** 选中某实例的某颗关键帧；at 是 clip 绝对秒，null = 只选实例不选帧。 */
  selectKey(instanceId: string, at: number | null): ClipLabMutation;
  /** 选中镜头面板 / 某颗镜头帧（t 为 clip 绝对秒，null = 只切镜头面板不选帧）。 */
  selectCameraKey(t: number | null): ClipLabMutation;
  setAutoKey(on: boolean): ClipLabMutation;
  setAutoIk(on: boolean): ClipLabMutation;
  undo(): Promise<ClipLabMutation>;
  newClip(): Promise<ClipLabMutation>;
  openClip(file: string): Promise<ClipLabMutation>;

  // ── 实例 / 固有素材 / 存在区间 ─────────────────────────────────────────
  addInstance(input: ClipLabAddInstanceInput): Promise<ClipLabMutation>;
  addText(input?: ClipLabAddTextInput): Promise<ClipLabMutation>;
  addCard(input?: ClipLabAddCardInput): Promise<ClipLabMutation>;
  removeInstance(id: string): Promise<ClipLabMutation>;
  /** 改静态出生布局 placement（仅当实例还没有任何关键帧；有关键帧请用 keyPose）。 */
  setPlacement(id: string, patch: Partial<CoreTransform>): Promise<ClipLabMutation>;
  setText(id: string, patch: Partial<CoreText>): Promise<ClipLabMutation>;
  setCard(id: string, patch: Partial<CoreCard>): Promise<ClipLabMutation>;
  /** 改程序化素材实例参数（instance.spec，浅合并；值传 undefined 删键回落素材默认值）。 */
  setSpec(id: string, patch: Readonly<Record<string, unknown>>): Promise<ClipLabMutation>;
  /**
   * 通用程序化实例操作（按已加载的 code.js 契约，不认具体素材）：
   * 读契约 / 当刻 props / 动作，按播放头或指定绝对秒写属性关键帧，按动作 id 烘焙动作块。
   * 与右栏 ProcSection / ProcActionsBlock 共用 writeCorePropKey / bakeCoreAction。
   */
  proc(id: string): ClipLabProcSnapshot | { readonly ok: false; readonly error: string };
  procSetProp(id: string, propId: string, value: number, at?: number): Promise<ClipLabMutation>;
  procBakeAction(id: string, actionId: string, options?: ClipLabProcActionOptions): Promise<ClipLabMutation>;
  /**
   * 快速注册一份程序化素材（engine:'code'）：先在浏览器里过源码门禁 + 导出校验（draw / inspect / actions），
   * 通过后 POST /proto/code 写 prototypes/<kind>/{proto.json,code.js} 并登记 project.json，再重读 scene。
   * 失败不写任何文件。
   */
  registerMaterial(input: { readonly kind: string; readonly source: string }): Promise<ClipLabMutation>;
  /** 直接改存在区间（严格校验不越界）；要自动撑长片段用 moveBlock。 */
  setExistence(id: string, patch: ClipLabExistencePatch): Promise<ClipLabMutation>;
  setFade(
    id: string,
    side: 'enter' | 'exit',
    dur: number | null,
    opacity?: readonly [number, number],
  ): Promise<ClipLabMutation>;
  /** 挪存在块：at/dur 绝对秒，超片尾自动延后时长；row 换轨；会写实 lane。 */
  moveBlock(id: string, patch: ClipLabBlockMove): Promise<ClipLabMutation>;

  // ── 姿态 / 关键帧 / IK ─────────────────────────────────────────────────
  /** 改静态骨姿态（仅当实例还没有任何关键帧；已有键帧请用 keyPose）。 */
  setPose(id: string, patch: Readonly<Record<string, number>>): Promise<ClipLabMutation>;
  /**
   * 在 clip 绝对时刻 at 写一颗整体姿态关键帧（内部换算成局部秒）。
   * base 可只给要改的通道；bones 只给要改的骨；ease 缺省不写（linear）/ 更新已有帧时保留原 ease。
   */
  keyPose(id: string, at: number, pose: ClipLabPoseInput, opts?: { readonly ease?: CoreEase }): Promise<ClipLabMutation>;
  /** 把 at 这一刻的当前有效姿态整体记成关键帧（与 UI「打关键帧」同一条 pinPoseKey）。 */
  pinPose(id: string, at?: number): Promise<ClipLabMutation>;
  /** 把关键帧从 clip 绝对时刻 from 挪到 to（可跨过其他帧；落到已有帧同一时刻被拒）。 */
  moveKey(id: string, from: number, to: number): Promise<ClipLabMutation>;
  /** 删掉 clip 绝对时刻 at 上的整体关键帧（所有通道在该时刻的帧一起删）。 */
  removeKey(id: string, at: number): Promise<ClipLabMutation>;
  setKeyEase(id: string, at: number, ease: CoreEase): Promise<ClipLabMutation>;
  /** 复位骨姿态：无任何关键帧时改静态姿态；有关键帧时在 at（缺省播放头）写零角度关键帧。 */
  resetPose(id: string, at?: number): Promise<ClipLabMutation>;
  /**
   * 自动 IK：把 boneId 所在单链（从链尾往回自动成链）解到 target（原型局部坐标），
   * 在 clip 绝对时刻 at（缺省播放头）写入链上各骨的新角度关键帧。
   */
  solveIk(id: string, boneId: string, target: { readonly x: number; readonly y: number }, at?: number): Promise<ClipLabMutation>;

  // ── 镜头轨道（镜头帧时刻都是 clip 绝对秒）──────────────────────────────
  setCameraStatic(patch: Partial<CameraPose>): Promise<ClipLabMutation>;
  keyCamera(t: number, patch: Partial<CameraPose>, ease?: CoreEase): Promise<ClipLabMutation>;
  moveCameraKey(from: number, to: number): Promise<ClipLabMutation>;
  removeCameraKey(t: number): Promise<ClipLabMutation>;
  setCameraKeyEase(t: number, ease: CoreEase): Promise<ClipLabMutation>;
  focusCamera(instanceId: string, at?: number): Promise<ClipLabMutation>;

  // ── 片段 / 工程 ────────────────────────────────────────────────────────
  setClipDuration(duration: number): Promise<ClipLabMutation>;
  setClipExit(exit: ClipCore['exit']): Promise<ClipLabMutation>;
  setClipTransition(next: ClipCore['transitionIn'] | null): Promise<ClipLabMutation>;
  setProjectOutput(w: number, h: number): Promise<ClipLabMutation>;
  setProjectFps(fps: number): Promise<ClipLabMutation>;

  // ── 项目级节拍（Project.beats，全片全局秒）─────────────────────────────────
  /** 读当前拍点表（深拷贝）；没有设置过返回 null。 */
  beatMap(): BeatMap | null;
  /** 整体写入拍点表（校验后按 at 排序去重）。 */
  setBeatMap(input: BeatMap): Promise<ClipLabMutation>;
  /** 只改 BPM，不重排已有拍点。 */
  setBpm(bpm: number): Promise<ClipLabMutation>;
  /** 按 BPM 从 0s 起等间隔生成整部片拍点（覆盖现有拍点）；bpm 缺省用 project.beats.bpm 或 120。 */
  generateBeats(bpm?: number): Promise<ClipLabMutation>;
  addBeat(at: number): Promise<ClipLabMutation>;
  moveBeat(from: number, to: number): Promise<ClipLabMutation>;
  removeBeat(at: number): Promise<ClipLabMutation>;
  /** 把 at（全局秒）的拍点设为 / 取消「循环拍点」：普通播放在它到同片段下一拍 / 片尾之间循环，逐拍与 PPT 下一步可跳出。 */
  setBeatLoop(at: number, loop: boolean): Promise<ClipLabMutation>;
  /** 自动补拍当前打开的片段：按 clip 关键帧显式落拍并把缺口补进拍点表（不删已有拍点；无缺口 changed:false）。 */
  autoFillClipBeats(): Promise<ClipLabMutation>;
  clearBeats(): Promise<ClipLabMutation>;

  // ── 音频（主轨 project.mainAudio / 当前 clip 子轨 clip.audio）────────────
  /** 加音频块：默认 2s 空占位（at 缺省当前播放头）；带 src+sourceDur 直接导入真实音频；可 snapToBeat 对最近拍点。 */
  addAudio(input?: ClipLabAddAudioInput): Promise<ClipLabMutation>;
  /** 给已有音频块导入 / 替换真实路径（占位首次导入自动扩到源时长；走 UI 同一文件校验）。 */
  importAudio(scope: ClipLabAudioScope, id: string, src: string, sourceDur: number): Promise<ClipLabMutation>;
  /** 改音频块字段：at / dur / srcOffset / volume / muted / sourceDur / src（子轨越界自动延长 clip.duration）。 */
  setAudio(scope: ClipLabAudioScope, id: string, patch: AudioPatch): Promise<ClipLabMutation>;
  removeAudio(scope: ClipLabAudioScope, id: string): Promise<ClipLabMutation>;
  /** 选中 / 取消选中音频块（切右栏属性坞；id=null 取消）。 */
  selectAudio(scope: ClipLabAudioScope, id: string | null): ClipLabMutation;
  /** 一键音频对拍：把该范围所有（或 ids 指定）音频起点对齐到最近拍点（缺省 0.5s 容差）。 */
  alignAudioToBeats(scope?: ClipLabAudioScope, options?: ClipLabAlignAudioOptions): Promise<ClipLabMutation>;
}

export function exposeClipLab(lab: ClipLab): void {
  if (env === undefined || env.DEV !== true) return;
  (window as unknown as { CLIPLAB?: ClipLab }).CLIPLAB = lab;
}

export function clearClipLab(): void {
  if (env === undefined || env.DEV !== true) return;
  delete (window as unknown as { CLIPLAB?: ClipLab }).CLIPLAB;
}

/** 供单测 / 工具读：关键帧通道名。 */
export function trackChannelsOf(instance: ClipInstance): { baseChannels: string[]; boneChannels: string[] } {
  const baseChannels = (['x', 'y', 'rot', 'scale'] as const).filter((channel) => (instance.motion?.base?.[channel]?.length ?? 0) > 0);
  const boneChannels = Object.keys(instance.motion?.bones ?? {}).sort();
  return { baseChannels, boneChannels };
}


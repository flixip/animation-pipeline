// 剪辑文档（`clips/*.json`）的读写：读走 `GET /doc`，写走 `POST /op`。
//
// 为什么不从 `/scene` 拿：`/scene` 是"打开工程就有"的那一份（工程 + 素材），剪辑文档只在进
// 剪辑区时需要。分成两条路，坏掉的某一段只坏这一段，不会让整个应用打不开。
import { ClipCoreSchema } from '../../contract/schema/clip-core.ts';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import { getJson, postDoc, postJson, SceneError } from '../store/dispatch.ts';
import type { WriterTarget } from '../store/dispatch.ts';
import { markWritten } from '../app/last-write.ts';
import { migrateActionLocks } from '../app/core-frame-locks.ts';

export interface LoadedClip {
  readonly clip: ClipCore;
  /** 读完（或写完）这一版的内容 hash：下一次写拿它当 `/op` 的 `base`。 */
  readonly hash: string;
}

/** 旧 `actionBlocks[].lockDur` 读入时就折成 frameLocks，界面与拖动统一只认锁帧。 */
const migrateClipLocks = (clip: ClipCore): ClipCore => {
  const legacy = clip.instances.some((item) => item.actionBlocks?.some((block) => block.lockDur === true) === true);
  if (!legacy) return clip;
  return { ...clip, instances: clip.instances.map(migrateActionLocks) };
};

const parseClip = (raw: unknown, file: string): ClipCore => {
  const parsed = ClipCoreSchema.safeParse(raw);
  if (parsed.success) return migrateClipLocks(parsed.data);
  throw new SceneError(
    `${file} 不是合法的剪辑文档`,
    parsed.error.issues.map((issue) => ({
      path: `${file} → ${issue.path.join('.')}`,
      message: issue.message,
    })),
  );
};

/** 读一份剪辑文档（工程根由调用方给，writer 无状态）。 */
export async function readClipDoc(target: WriterTarget, file: string): Promise<LoadedClip> {
  const body = await getJson(target, '/doc', { file });
  return {
    clip: parseClip(body.doc, file),
    hash: typeof body.hash === 'string' ? body.hash : '',
  };
}

/** 整份落盘；`base` 是乐观锁（撞了抛 409 的 `SceneError`）。 */
export async function writeClipDoc(
  target: WriterTarget,
  file: string,
  clip: ClipCore,
  base: string,
): Promise<LoadedClip & { readonly ms: number }> {
  const posted = await postDoc(target, file, clip, base === '' ? undefined : base);
  markWritten(file);
  return {
    clip: parseClip(posted.doc, file),
    hash: posted.hash,
    ms: posted.ms,
  };
}

/** 撤销一级（writer 的 `.bak`），然后把磁盘上的真值再读回来。 */
export async function undoClipDoc(target: WriterTarget, file: string): Promise<LoadedClip> {
  await postJson(target, '/undo', { file });
  return readClipDoc(target, file);
}
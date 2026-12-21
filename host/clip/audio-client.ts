// 音频文件树 / 上传客户端：走 writer 的 `/fs/tree` 与 `/asset?dir=media/audio`。
import { getJson, postBlob, type WriterTarget } from '../store/dispatch.ts';
import { audioAssetUrl, probeAudioDuration } from './audio-meta.ts';

export interface AudioTreeNode {
  readonly name: string;
  readonly path: string;
  readonly type: 'dir' | 'file';
  readonly children?: readonly AudioTreeNode[];
}

function normalizeNode(raw: unknown): AudioTreeNode | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const node = raw as { name?: unknown; path?: unknown; type?: unknown; children?: unknown };
  if (typeof node.name !== 'string' || typeof node.path !== 'string') return null;
  if (node.type === 'file') return { name: node.name, path: node.path, type: 'file' };
  if (node.type !== 'dir') return null;
  const children = Array.isArray(node.children)
    ? node.children.map(normalizeNode).filter((child): child is AudioTreeNode => child !== null)
    : [];
  if (children.length === 0) return null;
  return { name: node.name, path: node.path, type: 'dir', children };
}

export async function fetchAudioTree(target: WriterTarget): Promise<AudioTreeNode[]> {
  const body = await getJson(target, '/fs/tree');
  const entries = Array.isArray(body.entries) ? body.entries : [];
  return entries.map(normalizeNode).filter((node): node is AudioTreeNode => node !== null);
}

/** 上传音频到 `media/audio/`（尽量保留可读文件名），并探测源时长；返回路径 + 秒数。 */
export async function uploadAudioAsset(
  target: WriterTarget,
  file: File,
): Promise<{ readonly path: string; readonly sourceDur: number }> {
  const uploaded = await postBlob(
    target,
    '/asset',
    { dir: 'media/audio', name: file.name },
    file,
    file.type || 'application/octet-stream',
  );
  if (uploaded.path === null) throw new Error(uploaded.error ?? '上传音频失败');
  const url = audioAssetUrl(target, uploaded.path);
  if (url === null) throw new Error('上传音频失败：没有拿到文件路径');
  const sourceDur = await probeAudioDuration(url);
  return { path: uploaded.path, sourceDur };
}
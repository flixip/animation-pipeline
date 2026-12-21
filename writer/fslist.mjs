// B0b2 · 工程层 GET /fs：只读列目录，受 --fs-root 约束（arch-5 I9 第 6 / 7 条）
//
// 三条硬约束：realpath + 在 fs-root 内、不缓存、**不返回文件内容**。
// 列表只回答两件界面要问的事："这个目录是不是工程"、"哪个子目录是工程"。
import { existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { PathError, resolveWithin } from './paths.mjs';

/**
 * @param {string} targetPath 目录（绝对路径，或相对 fsRoot）
 * @param {string} fsRoot 边界（--fs-root）
 * @returns {Promise<{ path: string, parent: string | null, isProject: boolean, canInit: boolean,
 *   entries: { name: string, hasProject: boolean }[] }>}
 */
export async function listDir(targetPath, fsRoot) {
  const abs = resolveWithin(fsRoot, targetPath);

  let info;
  try {
    info = await stat(abs);
  } catch {
    throw new PathError(`目录不存在：${abs}`, String(targetPath));
  }
  if (!info.isDirectory()) throw new PathError(`不是目录：${abs}`, String(targetPath));

  const dirents = await readdir(abs, { withFileTypes: true });
  const entries = dirents
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      name: entry.name,
      hasProject: existsSync(path.join(abs, entry.name, 'project.json')),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const parent = path.dirname(abs);
  return {
    path: abs,
    // 到盘根就没有父目录；界面据此禁掉"上一级"，而不是造一个会被 400 拒掉的路径
    parent: parent === abs ? null : parent,
    isProject: existsSync(path.join(abs, 'project.json')),
    canInit: dirents.length === 0,
    entries,
  };
}

const TREE_SKIP = new Set(['.git', 'node_modules', 'dist', '.cache', '__pycache__']);
const AUDIO_EXTS = new Set(['.wav', '.mp3', '.ogg', '.m4a', '.aac', '.flac', '.webm', '.opus']);
const TREE_MAX_DEPTH = 5;
const TREE_MAX_ENTRIES = 500;

/**
 * 工程内音频文件树（只读、不读内容）：只列音频文件及其祖先目录。
 * 受 --project 根约束（resolveWithin），跳过隐藏目录 / 依赖 / 产物目录，限制深度与条目数。
 * 返回 `{ path, entries: [{ name, path, type:'dir', children } | { name, path, type:'file' }] }`。
 */
export async function listProjectTree(projectRoot) {
  const rootAbs = path.resolve(projectRoot);
  let count = 0;
  const walk = async (absDir, relDir, depth) => {
    let dirents;
    try {
      dirents = await readdir(absDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const sorted = [...dirents].sort((a, b) => a.name.localeCompare(b.name));
    const nodes = [];
    for (const entry of sorted) {
      if (count >= TREE_MAX_ENTRIES) break;
      if (entry.name.startsWith('.') || TREE_SKIP.has(entry.name)) continue;
      const rel = relDir === '' ? entry.name : `${relDir}/${entry.name}`;
      const abs = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        if (depth >= TREE_MAX_DEPTH) continue;
        const children = await walk(abs, rel, depth + 1);
        if (children.length > 0) {
          count += 1;
          nodes.push({ name: entry.name, path: rel, type: 'dir', children });
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!AUDIO_EXTS.has(ext)) continue;
        count += 1;
        nodes.push({ name: entry.name, path: rel, type: 'file' });
      }
    }
    return nodes;
  };
  const entries = await walk(rootAbs, '', 0);
  return { path: rootAbs, entries };
}

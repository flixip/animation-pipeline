// 成片编译的“读 → 校验 → 收集资产”阶段：把工程目录变成导出播放器可直接吃的纯数据。
// 只收成片用得到的东西：fig 纹理 / media 画法 / code.js 源码 / 实例 spec 里引用的 media/ 资产；
// 绘画台参考底图、未进入成片的素材不打包。
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ClipCoreSchema, ProjectSchema, PrototypeSchema } from '../contract/schema/index.ts';
import { validate } from '../contract/validate.ts';
import { assertCodeSource } from '../contract/code-source.ts';
import { filmPptPlans } from '../runtime/film-ppt.ts';

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const AUDIO_MIME_BY_EXT = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm',
};

const readJson = (root, rel) => {
  const abs = safeAssetPath(root, rel, '文档');
  if (!existsSync(abs)) throw new Error(`成片编译失败：${rel} 不存在`);
  try {
    return JSON.parse(readFileSync(abs, 'utf8'));
  } catch (error) {
    throw new Error(`成片编译失败：${rel} 不是合法 JSON（${error instanceof Error ? error.message : String(error)}）`);
  }
};

const checked = (schema, raw, rel) => {
  const result = validate(schema, raw, rel);
  if (!result.ok) {
    const first = result.errors[0];
    throw new Error(`成片编译失败：${first ? `${first.path} ${first.message}` : `${rel} 校验失败`}`);
  }
  return result.data;
};

/** 工程内相对路径 → 绝对路径（拒绝绝对路径与 `..`）。 */
function safeAssetPath(root, rel, label) {
  const raw = String(rel ?? '').replace(/\\/g, '/');
  if (raw === '' || path.isAbsolute(raw) || /^[A-Za-z]:/.test(raw) || raw.split('/').includes('..')) {
    throw new Error(`成片编译失败：${label}路径越界（${rel}）`);
  }
  const abs = path.resolve(root, raw);
  if (!abs.startsWith(`${path.resolve(root)}${path.sep}`)) {
    throw new Error(`成片编译失败：${label}路径越界（${rel}）`);
  }
  return abs;
}

function loadClips(root, project) {
  return project.clips.map((slot) => checked(ClipCoreSchema, readJson(root, slot.file), slot.file));
}

function loadPrototypes(root, project) {
  const seen = new Set();
  return project.prototypes.map((file) => {
    const proto = checked(PrototypeSchema, readJson(root, file), file);
    if (seen.has(proto.kind)) throw new Error(`成片编译失败：原型 kind 重复（${proto.kind}）`);
    seen.add(proto.kind);
    return proto;
  });
}

function collectCodeSources(root, prototypes) {
  const codes = {};
  for (const proto of prototypes) {
    if (proto.engine !== 'code') continue;
    const abs = safeAssetPath(root, proto.file, `原型 "${proto.kind}" 代码`);
    if (!existsSync(abs)) throw new Error(`成片编译失败：原型 "${proto.kind}" 的 ${proto.file} 不存在`);
    const source = readFileSync(abs, 'utf8');
    try {
      assertCodeSource(source, proto.kind);
    } catch (error) {
      throw new Error(`成片编译失败：原型 "${proto.kind}" 的 ${proto.file} 不合法（${error instanceof Error ? error.message : String(error)}）`);
    }
    codes[proto.file] = source;
  }
  return codes;
}

/** 明确引用：fig 部件上的 texture / media 画法；缺文件 = 编译错误（不能悄悄剥图）。 */
function requiredAssets(prototypes) {
  const out = [];
  for (const proto of prototypes) {
    if (proto.engine !== 'fig') continue;
    for (const part of proto.parts) {
      const paint = part.paint;
      if (paint?.type === 'shape' && paint.texture?.src) {
        out.push({ src: paint.texture.src, from: `原型 "${proto.kind}" 部件 "${part.id}" 的纹理` });
      }
      if (paint?.type === 'media' && paint.src) {
        out.push({ src: paint.src, from: `原型 "${proto.kind}" 部件 "${part.id}" 的媒体` });
      }
    }
  }
  return out;
}

function walkSpecStrings(value, out) {
  if (typeof value === 'string') {
    if (/^media\/[^\s]+\.(?:png|jpe?g|webp|gif)$/i.test(value)) out.add(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) walkSpecStrings(item, out);
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) walkSpecStrings(item, out);
  }
}

/** 猜测性引用：program 素材 spec 里以 media/ 开头且带图片扩展名的字符串，存在才打包。 */
function optionalSpecAssets(prototypes, clips) {
  const found = new Set();
  for (const proto of prototypes) if (proto.engine === 'code') walkSpecStrings(proto.spec, found);
  for (const clip of clips) {
    for (const instance of clip.instances) walkSpecStrings(instance.spec, found);
  }
  return [...found];
}

function dataUrlOf(root, rel, from, required) {
  const abs = safeAssetPath(root, rel, '资产');
  if (!existsSync(abs)) {
    if (required) throw new Error(`成片编译失败：找不到${from}（${rel}）`);
    return null;
  }
  const ext = path.extname(abs).toLowerCase();
  const mime = MIME_BY_EXT[ext];
  if (mime === undefined) {
    if (required) throw new Error(`成片编译失败：${from}（${rel}）不是支持的图片格式（png/jpg/webp/gif）`);
    return null;
  }
  return `data:${mime};base64,${readFileSync(abs).toString('base64')}`;
}

/** 成片里所有非空音频引用：主轨 project.mainAudio + 各段子轨 clip.audio。空占位（src:''）跳过。 */
function audioSources(project, clips) {
  const out = [];
  for (const block of project.mainAudio ?? []) {
    if (block.src !== '') out.push({ src: block.src, from: `主轨音频 "${block.id}"` });
  }
  for (const clip of clips) {
    for (const block of clip.audio ?? []) {
      if (block.src !== '') out.push({ src: block.src, from: `片段 "${clip.id}" 子轨音频 "${block.id}"` });
    }
  }
  return out;
}

function audioDataUrlOf(root, rel, from) {
  const abs = safeAssetPath(root, rel, '音频');
  if (!existsSync(abs)) throw new Error(`成片编译失败：找不到${from}（${rel}）`);
  const ext = path.extname(abs).toLowerCase();
  const mime = AUDIO_MIME_BY_EXT[ext];
  if (mime === undefined) {
    throw new Error(`成片编译失败：${from}（${rel}）不是支持的音频格式`);
  }
  return `data:${mime};base64,${readFileSync(abs).toString('base64')}`;
}

function collectAssets(root, prototypes, clips, project) {
  const assets = {};
  const required = requiredAssets(prototypes);
  for (const item of required) {
    const dataUrl = dataUrlOf(root, item.src, item.from, true);
    if (dataUrl !== null) assets[item.src] = dataUrl;
  }
  for (const src of optionalSpecAssets(prototypes, clips)) {
    if (assets[src] !== undefined) continue;
    const dataUrl = dataUrlOf(root, src, ' spec 资产', false);
    if (dataUrl !== null) assets[src] = dataUrl;
  }
  for (const item of audioSources(project, clips)) {
    assets[item.src] = audioDataUrlOf(root, item.src, item.from);
  }
  return assets;
}

/** 读工程并校验；返回导出载荷所需的全部数据 + 页内拍点。 */
export function readFilmForExport(rootDir) {
  const root = path.resolve(rootDir);
  if (!existsSync(root)) throw new Error(`成片编译失败：工程根不存在（${root}）`);
  const project = checked(ProjectSchema, readJson(root, 'project.json'), 'project.json');
  const clips = loadClips(root, project);
  if (clips.length === 0) throw new Error('成片编译失败：工程里没有 clip');
  const prototypes = loadPrototypes(root, project);
  const codes = collectCodeSources(root, prototypes);
  const assets = collectAssets(root, prototypes, clips, project);
  const plans = filmPptPlans(clips, project);
  return { root, project, clips, prototypes, codes, assets, plans };
}
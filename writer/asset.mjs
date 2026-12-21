// 工程资产（图片 / 音频）：字节流进出工程内目录，不进撤销。
//
// 安全口径与文档层一致：只收工程根相对路径，经 `resolveInside`（拒绝对路径 / '..' / 越界软链）。
// - 上传：图片落 `media/*`（按内容 hash 命名，沿用旧行为）；音频落 `media/audio/*`（保留可读原文件名，
//   重名且内容不同再加 hash 后缀）；有大小上限（图片 12MB / 音频 64MB）。
// - 读取：图片仍只允许 `media/` 下；音频额外允许读取工程内任意音频扩展名文件（如 `audio-samples/x.wav`），
//   但同样经 `resolveInside` 限定在工程根内；其它文件（project.json 等）依旧拒绝。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { resolveInside } from './paths.mjs';

/** 图片：只认这几种（draw 的 `accept` 同口径）。 */
const IMAGE_TYPE_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

/** 音频：浏览器常见容器；`.opus` 走 ogg 容器。 */
const AUDIO_TYPE_EXT = {
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/flac': '.flac',
  'audio/x-flac': '.flac',
  'audio/webm': '.webm',
};
const AUDIO_EXT_TYPE = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.webm': 'audio/webm',
  '.opus': 'audio/ogg',
};

const EXT_TYPE = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  ...AUDIO_EXT_TYPE,
};
const MAX_ASSET = 12 * 1024 * 1024;
const MAX_AUDIO_ASSET = 64 * 1024 * 1024;
const ASSET_PREFIX = 'media/';
const AUDIO_PREFIX = 'media/audio/';
const AUDIO_EXTENSIONS = new Set(Object.keys(AUDIO_EXT_TYPE));

export class AssetError extends Error {
  constructor(message, issues) {
    super(message);
    this.name = 'AssetError';
    this.status = 400;
    this.issues = issues ?? [{ path: '(asset)', message }];
  }
}

const inMedia = (rel) => typeof rel === 'string' && rel.replace(/\\/g, '/').startsWith(ASSET_PREFIX);
const normalized = (rel) => String(rel).replace(/\\/g, '/');

function audioFileType(relPath) {
  const ext = path.extname(normalized(relPath)).toLowerCase();
  return AUDIO_EXT_TYPE[ext];
}

/** 依据 MIME / 原文件名判断这次上传是图片还是音频，返回扩展名。 */
function resolveUploadKind(type, name) {
  const cleanType = String(type ?? '').split(';')[0].trim().toLowerCase();
  if (IMAGE_TYPE_EXT[cleanType] !== undefined) return { kind: 'image', ext: IMAGE_TYPE_EXT[cleanType], type: cleanType };
  if (AUDIO_TYPE_EXT[cleanType] !== undefined) return { kind: 'audio', ext: AUDIO_TYPE_EXT[cleanType], type: cleanType };
  const ext = path.extname(String(name ?? '')).toLowerCase();
  if (AUDIO_EXTENSIONS.has(ext)) return { kind: 'audio', ext, type: AUDIO_EXT_TYPE[ext] };
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
    const imageType = ext === '.jpeg' ? 'image/jpeg' : EXT_TYPE[ext];
    return { kind: 'image', ext: ext === '.jpeg' ? '.jpg' : ext, type: imageType };
  }
  throw new AssetError(`不认的资产类型：${cleanType || '(空)'}${name ? `（${name}）` : ''}`);
}

/** 保留可读原文件名：去掉目录、控制符与奇怪符号；过长截断；确保保留正确的音频扩展名。 */
function safeAudioName(name, ext) {
  const base = path.basename(normalized(name || '')).replace(/\.[^.]+$/, '');
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 60);
  if (cleaned === '') return '';
  return `${cleaned}${ext}`;
}

/**
 * 存一份资产：`{ dir: 'media/ref', bytes, type, name? }` → `{ path, type }`（path 是工程根相对路径）。
 * 音频必须落在 `media/audio` 下（保留可读文件名）；图片沿用 `media/*` + 内容 hash。
 */
export function saveAsset(rootDir, { dir = 'media/ref', bytes, type, name = '' }) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) throw new AssetError('资产是空文件');
  const upload = resolveUploadKind(type, name);
  const limit = upload.kind === 'audio' ? MAX_AUDIO_ASSET : MAX_ASSET;
  if (bytes.length > limit) {
    throw new AssetError(
      `${upload.kind === 'audio' ? '音频' : '资产'}超过 ${Math.round(limit / 1024 / 1024)} MB`,
    );
  }
  const dirRel = String(dir).replace(/\\/g, '/').replace(/\/+$/, '');
  if (upload.kind === 'audio') {
    if (dirRel !== 'media/audio' && !dirRel.startsWith(AUDIO_PREFIX)) {
      throw new AssetError(`音频资产目录必须在 ${AUDIO_PREFIX} 下：${dirRel}`);
    }
  } else if (!inMedia(`${dirRel}/`)) {
    throw new AssetError(`资产目录必须在 ${ASSET_PREFIX} 下：${dirRel}`);
  }

  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  let filename = `${hash}${upload.ext}`;
  if (upload.kind === 'audio') {
    const readable = safeAudioName(name, upload.ext);
    if (readable !== '') {
      const preferred = `${dirRel}/${readable}`;
      const preferredAbs = resolveInside(rootDir, preferred);
      if (!existsSync(preferredAbs) || readFileSync(preferredAbs).equals(bytes)) {
        filename = readable;
      } else {
        const stem = readable.slice(0, -upload.ext.length);
        filename = `${stem}-${hash.slice(0, 6)}${upload.ext}`;
      }
    }
  }
  const rel = `${dirRel}/${filename}`;
  const abs = resolveInside(rootDir, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, bytes);
  return { path: rel, type: upload.type };
}

/** 读一份资产；类型按扩展名回，读不到抛 AssetError（不是 500）。 */
export function readAsset(rootDir, relPath) {
  const audioType = audioFileType(relPath);
  if (audioType !== undefined) {
    const abs = resolveInside(rootDir, relPath);
    if (!existsSync(abs)) throw new AssetError(`资产不存在：${relPath}`);
    return { bytes: readFileSync(abs), type: audioType };
  }
  if (!inMedia(relPath)) throw new AssetError(`资产路径必须在 ${ASSET_PREFIX} 下：${relPath}`);
  const abs = resolveInside(rootDir, relPath);
  if (!existsSync(abs)) throw new AssetError(`资产不存在：${relPath}`);
  const ext = path.extname(abs).toLowerCase();
  return { bytes: readFileSync(abs), type: EXT_TYPE[ext] ?? 'application/octet-stream' };
}

/** 删一份资产；本来就不在也算成功（参考图"移除"不该因为重复点而报错）。 */
export function removeAsset(rootDir, relPath) {
  if (!inMedia(relPath)) throw new AssetError(`资产路径必须在 ${ASSET_PREFIX} 下：${relPath}`);
  const abs = resolveInside(rootDir, relPath);
  if (existsSync(abs)) rmSync(abs);
  return { path: relPath };
}
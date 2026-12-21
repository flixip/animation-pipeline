// 资产层（M3-09 参考图）：字节流进出工程内 `media/`，不进撤销。
// 仍在 root 解析之后进来，沿用文档层的根约束。
import { saveAsset, readAsset, removeAsset } from './asset.mjs';
import { readBinary, send, sendBytes } from './http-io.mjs';

/**
 * 解析单段字节 Range：返回 `{start, end}`；不认识的写法返回 `'ignore'`（按整份 200 回）；
 * 语法是 bytes=... 但越界 / 非法时返回 null（416）。
 */
function parseByteRange(header, total) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return 'ignore';
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return null;
  let start;
  let end;
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0 || total === 0) return null;
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? total - 1 : Number(rawEnd);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null;
    if (start >= total || end < start) return null;
    end = Math.min(end, total - 1);
  }
  return { start, end };
}

/** `<audio>` 拖动/定位依赖 206；没有 Range 时浏览器 seek 会回到 0，逐帧重设就会卡死。 */
function sendAssetBytes(req, res, asset) {
  const total = asset.bytes.length;
  const header = req.headers.range;
  const parsed = typeof header === 'string' && header.trim() !== '' ? parseByteRange(header, total) : 'ignore';
  if (parsed === null) {
    sendBytes(res, 416, Buffer.alloc(0), asset.type, {
      'accept-ranges': 'bytes',
      'content-range': `bytes */${total}`,
    });
    return;
  }
  if (parsed === 'ignore') {
    sendBytes(res, 200, asset.bytes, asset.type, { 'accept-ranges': 'bytes' });
    return;
  }
  const chunk = asset.bytes.subarray(parsed.start, parsed.end + 1);
  sendBytes(res, 206, chunk, asset.type, {
    'accept-ranges': 'bytes',
    'content-range': `bytes ${parsed.start}-${parsed.end}/${total}`,
  });
}

/** 接住资产请求就返回 true；没接住交给下一层。 */
export async function matchAssetRoute(req, url, { res, root }) {
  if (req.method === 'POST' && url.pathname === '/asset') {
    const bytes = await readBinary(req);
    const saved = saveAsset(root, {
      dir: url.searchParams.get('dir') ?? 'media/ref',
      bytes,
      type: req.headers['content-type'] ?? '',
      name: url.searchParams.get('name') ?? '',
    });
    send(res, 200, { ok: true, path: saved.path, url: saved.path });
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/asset') {
    const target = url.searchParams.get('path') ?? '';
    const asset = readAsset(root, target);
    sendAssetBytes(req, res, asset);
    return true;
  }

  if (req.method === 'DELETE' && url.pathname === '/asset') {
    send(res, 200, { ok: true, ...removeAsset(root, url.searchParams.get('path') ?? '') });
    return true;
  }

  return false;
}

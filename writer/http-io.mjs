// 路由共用的响应写法与请求体读取：send/sendBytes 统一带 CORS 头；
// readBody 限 8 MB 解 JSON（op 的 doc 是整份文档）；readBinary 限 9 MB 收字节（参考图常见 2–8 MB）。
import { AssetError } from './asset.mjs';
import { WriteError } from './write.mjs';

export const MAX_BODY = 8 * 1024 * 1024;

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, x-project-root, range',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
};

export function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    ...CORS_HEADERS,
  });
  res.end(body);
}

export function sendBytes(res, status, bytes, type, extraHeaders = {}) {
  res.writeHead(status, {
    'content-type': type,
    'content-length': bytes.length,
    ...CORS_HEADERS,
    ...extraHeaders,
  });
  res.end(bytes);
}

export async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) {
      throw new WriteError('请求体超过 8 MB', [
        { path: '(body)', message: 'op 的 doc 是整份文档，但单份文档不该超过 8 MB' },
      ]);
    }
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    throw new WriteError('请求体不是合法 JSON', [
      { path: '(body)', message: error.message },
    ]);
  }
}

/** 二进制请求体（参考图上传）：上限比 JSON 宽，9 MB（图片常见 2–8 MB）。 */
export async function readBinary(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 9 * 1024 * 1024) {
      throw new AssetError('参考图超过 9 MB：先压一下再传');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

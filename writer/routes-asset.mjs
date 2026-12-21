// 资产层（M3-09 参考图）：字节流进出工程内 `media/`，不进撤销。
// 仍在 root 解析之后进来，沿用文档层的根约束。
import { saveAsset, readAsset, removeAsset } from './asset.mjs';
import { readBinary, send, sendBytes } from './http-io.mjs';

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
    sendBytes(res, 200, asset.bytes, asset.type);
    return true;
  }

  if (req.method === 'DELETE' && url.pathname === '/asset') {
    send(res, 200, { ok: true, ...removeAsset(root, url.searchParams.get('path') ?? '') });
    return true;
  }

  return false;
}

// 文档层路由：从这里开始才需要"当前工程根"（server.mjs 完成 resolveRootWithin 之后才进来）。
// `?root=` 是给 `<img src>` 用的：标签发不出请求头，参考图只能走查询串（头优先）；资产进出走 routes-asset.mjs。
import { createProto, exportFilm } from './projectops.mjs';
import { createCodeProto } from './proto-code.mjs';
import { duplicateProto, renameProto, deleteProto } from './proto-ops.mjs';
import { readDoc, readProject } from './read.mjs';
import { listProjectTree } from './fslist.mjs';
import { WriteError, undo, writeDoc } from './write.mjs';
import { readBody, send } from './http-io.mjs';

/** 接住文档层请求就返回 true；没接住由 server.mjs 回 404。 */
export async function matchDocRoute(req, url, { res, root, fsRoot }) {
  // 音频文件树：只列工程内音频文件 + 祖先目录，不读内容，供右侧属性坞的音频选择器用。
  if (req.method === 'GET' && url.pathname === '/fs/tree') {
    send(res, 200, { ok: true, ...(await listProjectTree(root)) });
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/scene') {
    const scene = await readProject(root);
    send(res, 200, { ok: true, ...scene });
    return true;
  }

  // 单份文档：剪辑区读 `clips/*.json` 用它（`/scene` 只给工程 + 素材，见 read.mjs）。
  if (req.method === 'GET' && url.pathname === '/doc') {
    const file = url.searchParams.get('file') ?? '';
    send(res, 200, { ok: true, ...(await readDoc(root, file)) });
    return true;
  }

  // 程序化素材快速注册：一次写完 code.js + proto.json 并登记进 project.json。
  if (req.method === 'POST' && url.pathname === '/proto/code') {
    const body = await readBody(req);
    send(res, 200, await createCodeProto(root, { kind: body.kind, source: body.source }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/proto') {
    const body = await readBody(req);
    send(res, 200, await createProto(root, { kind: typeof body.kind === 'string' && body.kind !== '' ? body.kind : undefined }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/proto/duplicate') {
    const body = await readBody(req);
    send(res, 200, await duplicateProto(root, { kind: String(body.kind ?? '') }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/proto/rename') {
    const body = await readBody(req);
    send(res, 200, await renameProto(root, { kind: String(body.kind ?? ''), next: String(body.next ?? '') }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/proto/delete') {
    const body = await readBody(req);
    send(res, 200, await deleteProto(root, { kind: String(body.kind ?? '') }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/op') {
    const body = await readBody(req);
    if (typeof body.file !== 'string') {
      throw new WriteError('op 缺 file', [{ path: '(op)', message: 'op 的形状是 { file, doc, base? }' }]);
    }
    const result = await writeDoc(root, body.file, body.doc, { base: body.base });
    send(res, 200, result);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/undo') {
    const body = await readBody(req);
    if (typeof body.file !== 'string') {
      throw new WriteError('undo 缺 file', [
        { path: '(undo)', message: 'undo 需要 file：后端不记"上一次写的是哪份"（A8）' },
      ]);
    }
    send(res, 200, await undo(root, body.file));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/export') {
    const body = await readBody(req);
    send(res, 200, await exportFilm(root, { mode: body.mode, out: body.out }, { fsRoot }));
    return true;
  }

  return false;
}

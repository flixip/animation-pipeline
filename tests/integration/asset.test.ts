// M3-09 资产路由（参考图）：POST /asset 落 `media/ref/<hash>.<ext>`、GET 原样回、DELETE 移除。
//
// 这里只测 writer 的边界，不测绘画台的坞：目录白名单（必须 `media/`）、类型白名单、
// 同图同 hash（重复上传不涨文件数）、读不到 / 越界都报 400 而不是 500。
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startWriterServer } from '../../writer/server.mjs';

/** 1×1 透明 PNG（67 字节），够当"合法图片"用。 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let work: string;
let base = '';
let close: () => Promise<void>;

beforeAll(async () => {
  work = mkdtempSync(path.join(tmpdir(), 'anim-asset-'));
  const started = await startWriterServer({ root: work, fsRoot: work });
  base = started.url;
  close = started.close;
});

afterAll(async () => {
  await close();
  rmSync(work, { recursive: true, force: true });
});

const post = (bytes: Buffer, type: string, dir = 'media/ref'): Promise<Response> =>
  fetch(`${base}/asset?dir=${encodeURIComponent(dir)}`, {
    method: 'POST',
    headers: { 'content-type': type, 'x-project-root': work },
    body: new Uint8Array(bytes),
  });

describe('参考图资产路由', () => {
  it('上传到 media/ref/<hash>.png，重复上传同一张不新增文件', async () => {
    const first = await post(PNG, 'image/png');
    expect(first.status).toBe(200);
    const body = (await first.json()) as { path: string };
    expect(body.path).toMatch(/^media\/ref\/[0-9a-f]{16}\.png$/);
    expect(existsSync(path.join(work, body.path))).toBe(true);

    const second = await post(PNG, 'image/png');
    expect(((await second.json()) as { path: string }).path).toBe(body.path);
    expect(readdirSync(path.join(work, 'media', 'ref')).length).toBe(1);
  });

  it('GET 原样回字节与类型；读完再 DELETE 就没了', async () => {
    const saved = (await (await post(PNG, 'image/png')).json()) as { path: string };
    const got = await fetch(`${base}/asset?path=${encodeURIComponent(saved.path)}`, { headers: { 'x-project-root': work } });
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await got.arrayBuffer()).equals(PNG)).toBe(true);

    const del = await fetch(`${base}/asset?path=${encodeURIComponent(saved.path)}`, { method: 'DELETE', headers: { 'x-project-root': work } });
    expect(del.status).toBe(200);
    expect(existsSync(path.join(work, saved.path))).toBe(false);
    const gone = await fetch(`${base}/asset?path=${encodeURIComponent(saved.path)}`, { headers: { 'x-project-root': work } });
    expect(gone.status).toBe(400);
  });

  it('目录不在 media/ 下 / 类型不认 / 空文件都拒绝', async () => {
    expect((await post(PNG, 'image/png', 'clips')).status).toBe(400);
    expect((await post(PNG, 'text/plain')).status).toBe(400);
    expect((await post(Buffer.alloc(0), 'image/png')).status).toBe(400);
  });

  it('读 media/ 外的路径被拒（不能当任意文件读的口子）', async () => {
    const res = await fetch(`${base}/asset?path=${encodeURIComponent('project.json')}`, { headers: { 'x-project-root': work } });
    expect(res.status).toBe(400);
  });
});

describe('音频资产与工程文件树', () => {
  const postAudio = (bytes: Buffer, name: string, type = 'audio/wav'): Promise<Response> =>
    fetch(`${base}/asset?dir=media%2Faudio&name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: { 'content-type': type, 'x-project-root': work },
      body: new Uint8Array(bytes),
    });

  it('上传音频保留可读文件名；同名不同内容加 hash 后缀', async () => {
    const first = await postAudio(Buffer.from('RIFF-aaa'), '许文乐 配音.wav');
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { path: string };
    expect(firstBody.path).toBe('media/audio/许文乐 配音.wav');
    expect(existsSync(path.join(work, firstBody.path))).toBe(true);

    const same = await postAudio(Buffer.from('RIFF-aaa'), '许文乐 配音.wav');
    expect(((await same.json()) as { path: string }).path).toBe(firstBody.path);

    const other = await postAudio(Buffer.from('RIFF-bbb'), '许文乐 配音.wav');
    const otherPath = ((await other.json()) as { path: string }).path;
    expect(otherPath).toMatch(/^media\/audio\/许文乐 配音-[0-9a-f]{6}\.wav$/);
  });

  it('音频只能传到 media/audio 下；非法类型拒绝', async () => {
    const wrongDir = await fetch(`${base}/asset?dir=${encodeURIComponent('media/ref')}&name=a.wav`, {
      method: 'POST',
      headers: { 'content-type': 'audio/wav', 'x-project-root': work },
      body: new Uint8Array(Buffer.from('RIFF-x')),
    });
    expect(wrongDir.status).toBe(400);
    expect((await postAudio(Buffer.from('hello'), 'a.txt', 'text/plain')).status).toBe(400);
  });

  it('允许读取工程内任意音频路径（含 audio-samples/），但其它文件仍被拒', async () => {
    mkdirSync(path.join(work, 'audio-samples'), { recursive: true });
    writeFileSync(path.join(work, 'audio-samples', 'demo.wav'), Buffer.from('RIFF-demo'));
    const res = await fetch(`${base}/asset?path=${encodeURIComponent('audio-samples/demo.wav')}`, {
      headers: { 'x-project-root': work },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/wav');
    expect(Buffer.from(await res.arrayBuffer()).equals(Buffer.from('RIFF-demo'))).toBe(true);
    const json = await fetch(`${base}/asset?path=${encodeURIComponent('clips/intro.json')}`, {
      headers: { 'x-project-root': work },
    });
    expect(json.status).toBe(400);
  });

  it('音频 GET 支持单段 Range（<audio> 拖动/定位依赖 206）', async () => {
    const saved = (await (await postAudio(Buffer.from('0123456789'), 'range.wav')).json()) as { path: string };
    const url = `${base}/asset?path=${encodeURIComponent(saved.path)}`;
    const headers = { 'x-project-root': work };
    const full = await fetch(url, { headers });
    expect(full.status).toBe(200);
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await full.arrayBuffer()).toString()).toBe('0123456789');

    const mid = await fetch(url, { headers: { ...headers, range: 'bytes=2-5' } });
    expect(mid.status).toBe(206);
    expect(mid.headers.get('accept-ranges')).toBe('bytes');
    expect(mid.headers.get('content-range')).toBe('bytes 2-5/10');
    expect(mid.headers.get('content-length')).toBe('4');
    expect(Buffer.from(await mid.arrayBuffer()).toString()).toBe('2345');

    const tail = await fetch(url, { headers: { ...headers, range: 'bytes=6-' } });
    expect(tail.status).toBe(206);
    expect(tail.headers.get('content-range')).toBe('bytes 6-9/10');
    expect(Buffer.from(await tail.arrayBuffer()).toString()).toBe('6789');

    const suffix = await fetch(url, { headers: { ...headers, range: 'bytes=-3' } });
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get('content-range')).toBe('bytes 7-9/10');
    expect(Buffer.from(await suffix.arrayBuffer()).toString()).toBe('789');

    const bad = await fetch(url, { headers: { ...headers, range: 'bytes=20-30' } });
    expect(bad.status).toBe(416);
    expect(bad.headers.get('content-range')).toBe('bytes */10');
  });

  it('GET /fs/tree 只列音频文件及祖先目录，不列非音频与跳过目录', async () => {
    mkdirSync(path.join(work, 'clips'), { recursive: true });
    writeFileSync(path.join(work, 'clips', 'a.json'), '{}');
    mkdirSync(path.join(work, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(path.join(work, 'node_modules', 'pkg', 'x.wav'), 'x');
    const res = await fetch(`${base}/fs/tree`, { headers: { 'x-project-root': work } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      entries: { name: string; path: string; type: string; children?: unknown[] }[];
    };
    expect(body.ok).toBe(true);
    const topNames = body.entries.map((entry) => entry.name);
    expect(topNames).toContain('media');
    expect(topNames).toContain('audio-samples');
    expect(topNames).not.toContain('clips');
    expect(topNames).not.toContain('node_modules');
    const samples = body.entries.find((entry) => entry.name === 'audio-samples') as {
      children?: { path: string; type: string }[];
    };
    expect(samples.children?.some((node) => node.path === 'audio-samples/demo.wav' && node.type === 'file')).toBe(true);
  });
});

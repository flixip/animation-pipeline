// 成片编译：工程 → 单文件 HTML（样式/脚本/画作数据/图片 base64/code.js 源码全部内联）。
// 支持两种只读播放器：video（连续成片时间轴）与 ppt（左缩略图竖条 + 右舞台 + 拍点推进）。
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './project.mjs';
import { readFilmForExport } from './export-assets.mjs';
import { bundlePlayerJs } from './export-bundle.mjs';

const escapeHtml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 内联 JSON 时把 `<` 转义成 \u003c，避免正文/代码里的 `</script>` 提前结束脚本块。 */
const inlineJson = (value) =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

/** 导出文件名：IdSchema 只禁空白，仍要清洗路径非法字符。 */
export function defaultHtmlFileName(projectId, player) {
  const raw = String(projectId || 'film')
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .slice(0, 80);
  const safe = raw.replace(/^_+|_+$/g, '');
  return `${safe || 'film'}-${player === 'ppt' ? 'ppt' : 'video'}.html`;
}

const BOOT_CSS = `
html, body { margin: 0; height: 100%; background: #070a10; color: #dbe6f4;
  font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif; }
.film-boot { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 14px; color: #8b9bb0; font-size: 13px; letter-spacing: .02em; }
.film-boot-spinner { width: 28px; height: 28px; border-radius: 50%;
  border: 2px solid rgba(106,169,255,.18); border-top-color: #6aa9ff; animation: film-spin .9s linear infinite; }
@keyframes film-spin { to { transform: rotate(360deg); } }
`;

function htmlDocument(payload, js) {
  const title = escapeHtml(payload.project.title || '未命名成片');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>${BOOT_CSS}</style>
</head>
<body>
<div id="film-root"><div class="film-boot"><div class="film-boot-spinner"></div><div>正在加载成片…</div></div></div>
<script>window.__FILM_EXPORT__ = ${inlineJson(payload)};</script>
<script>${js}</script>
</body>
</html>
`;
}

/**
 * 编译工程为单 HTML。
 * @param {string} rootDir 工程根
 * @param {{ player?: 'video' | 'ppt' }} [options]
 */
export async function compileFilmHtml(rootDir, options = {}) {
  const player = options.player ?? 'video';
  if (player !== 'video' && player !== 'ppt') {
    throw new Error(`不认识的导出播放器：${player}（只支持 video / ppt）`);
  }
  const data = await readFilmForExport(rootDir);
  const js = await bundlePlayerJs();
  const payload = {
    kind: player,
    project: data.project,
    clips: data.clips,
    prototypes: data.prototypes,
    codes: data.codes,
    assets: data.assets,
    plans: data.plans,
  };
  const html = htmlDocument(payload, js);
  const bytes = Buffer.byteLength(html, 'utf8');
  return {
    player,
    title: data.project.title,
    fileName: defaultHtmlFileName(data.project.id, player),
    html,
    bytes,
    assetCount: Object.keys(data.assets).length,
    plans: data.plans,
  };
}

async function main(argv = process.argv) {
  const { flags, positionals } = parseArgs(argv, ['--player']);
  const player = flags.player === 'ppt' ? 'ppt' : 'video';
  const root = path.resolve(String(flags.project ?? positionals[0] ?? 'projects/demo'));
  const compiled = await compileFilmHtml(root, { player });
  const outArg = flags.out === undefined ? undefined : path.resolve(String(flags.out));
  const outFile =
    outArg !== undefined && path.extname(outArg).toLowerCase() === '.html'
      ? outArg
      : path.join(outArg ?? path.join(root, 'dist'), compiled.fileName);
  await mkdir(path.dirname(outFile), { recursive: true });
  await writeFile(outFile, compiled.html, 'utf8');
  console.log(
    `[export-html] ${compiled.player} → ${outFile}（${(compiled.bytes / 1024).toFixed(1)} KB，内联资产 ${compiled.assetCount} 个）`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`[export-html] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
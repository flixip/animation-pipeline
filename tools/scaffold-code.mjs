// node tools/scaffold-code.mjs --project projects/demo --brief brief.json [--kind <kind>]
//
// 编写期脚手架：brief（一次性作者输入）→ 生成纯 ESM code.js → 用与 runtime 同一套校验
// （assertCodeSource / assertCodeExport / evalAction 冒烟）→ 调 writer 的 createCodeProto 写盘并登记。
//
// brief 不是契约、不落进工程；生成后 code.js 就是唯一真源（arch-0 A14.2 / arch-1.6 H5）。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertCodeSource } from '../contract/code-source.ts';
import { assertCodeExport } from '../runtime/interpreters/code.ts';
import { evalAction, resolvePropertyDefaults } from '../runtime/action-wrap.ts';
import { createCodeProto } from '../writer/proto-code.mjs';
import { parseArgs, resolveProject } from './project.mjs';
import { generateCodeSource } from './scaffold/code-template.mjs';

const USAGE = '用法：node tools/scaffold-code.mjs --project projects/<工程> --brief <brief.json> [--kind <kind>] [--dry-run]';

/** 在内存里执行同一套加载校验：源码门禁 → 导出形状 → 每条固有动作首/中/尾求值冒烟。 */
export async function validateGeneratedSource(source, kind) {
  assertCodeSource(source, kind);
  const url = `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`;
  const mod = await import(url);
  const exported = assertCodeExport(mod.default, kind);
  const defaults = resolvePropertyDefaults(exported.properties ?? {});
  for (const action of exported.actions ?? []) {
    for (const t of [0, 0.5, 1]) evalAction(action, t, defaults);
  }
  return exported;
}

function briefOf(flags) {
  if (typeof flags.brief !== 'string' || flags.brief.trim() === '') throw new Error(`缺少 --brief <brief.json>\n${USAGE}`);
  const briefPath = path.resolve(flags.brief);
  let brief;
  try {
    brief = JSON.parse(readFileSync(briefPath, 'utf8'));
  } catch (error) {
    throw new Error(`读不了 brief（${briefPath}）：${error instanceof Error ? error.message : String(error)}`);
  }
  if (brief === null || typeof brief !== 'object' || Array.isArray(brief)) throw new Error('brief 顶层必须是 JSON 对象');
  if (typeof flags.kind === 'string' && flags.kind.trim() !== '') {
    if (brief.kind !== undefined && brief.kind !== flags.kind) throw new Error('brief.kind 与 --kind 冲突，只留一个');
    brief = { ...brief, kind: flags.kind };
  }
  return brief;
}

function projectRootOf(flags, positionals) {
  const project = flags.project ?? positionals[0];
  if (typeof project !== 'string' || project.trim() === '') throw new Error(`缺少工程目录（--project projects/<工程>）\n${USAGE}`);
  return resolveProject(['node', 'tools/scaffold-code.mjs', '--project', project]).root;
}

export async function scaffoldCode({ brief, root, dryRun = false }) {
  const source = generateCodeSource(brief);
  const exported = await validateGeneratedSource(source, brief.kind);
  if (dryRun) return { ok: true, kind: brief.kind, source, exported, written: false };
  const written = await createCodeProto(root, { kind: brief.kind, source });
  return { ok: true, kind: brief.kind, source, exported, written };
}

async function main() {
  const { flags, positionals } = parseArgs(process.argv, ['--brief', '--kind']);
  const brief = briefOf(flags);
  const root = projectRootOf(flags, positionals);
  const result = await scaffoldCode({ brief, root, dryRun: flags['dry-run'] === true });
  const props = Object.keys(result.exported.properties ?? {});
  const actions = (result.exported.actions ?? []).map((item) => item.id);
  if (result.written === false) {
    console.log(`dry-run ok: ${result.kind}  properties=[${props.join(', ')}]  actions=[${actions.join(', ')}]`);
    return;
  }
  console.log(`scaffold ok: ${result.kind}  file=${result.written.file}  properties=[${props.join(', ')}]  actions=[${actions.join(', ')}]`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
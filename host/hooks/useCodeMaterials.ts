// 工程里的程序化原型（engine:'code'）加载：每份 `code.js` 经 codeLoader 取源码，
// 依次过源码门禁 / 导出校验，变成统一 `Material`。绘画区与剪辑区共用这一份。
//
// 素材文件变了（换工程 / reload scene）就重载；正在加载或加载失败的 kind 都留在状态里，
// 画布用占位框兜底、右栏就近报原因（不会静默消失）。
import { useEffect, useMemo, useState } from 'react';
import type { Prototype } from '../../contract/schema/prototype.ts';
import type { Material } from '../../contract/types.ts';
import { createMaterial } from '../../runtime/interpreters/registry.ts';
import { createCodeLoader } from '../store/codeLoader.ts';
import type { WriterTarget } from '../store/dispatch.ts';

export interface CodeMaterialsState {
  readonly materials: ReadonlyMap<string, Material>;
  readonly errors: ReadonlyMap<string, string>;
  readonly loading: ReadonlySet<string>;
  readonly version: number;
}

const EMPTY: CodeMaterialsState = {
  materials: new Map(),
  errors: new Map(),
  loading: new Set(),
  version: 0,
};

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function useCodeMaterials(prototypes: readonly Prototype[], target: WriterTarget | null): CodeMaterialsState {
  const [state, setState] = useState<CodeMaterialsState>(EMPTY);
  const codeProtos = useMemo(
    () => prototypes.filter((proto): proto is Extract<Prototype, { engine: 'code' }> => proto.engine === 'code'),
    [prototypes],
  );
  const signature = useMemo(
    () =>
      `${target?.root ?? ''}\n${codeProtos
        .map((proto) => `${proto.kind}|${proto.file}|${JSON.stringify(proto.customActions ?? [])}`)
        .join('\n')}`,
    [target?.root, codeProtos],
  );

  useEffect(() => {
    if (target === null || codeProtos.length === 0) {
      setState(EMPTY);
      return;
    }
    let alive = true;
    const loading = new Set(codeProtos.map((proto) => proto.kind));
    setState((prev) => ({
      materials: new Map([...prev.materials].filter(([kind]) => loading.has(kind))),
      errors: new Map(),
      loading,
      version: prev.version + 1,
    }));
    const loader = createCodeLoader(target.root);
    void Promise.all(
      codeProtos.map(async (proto) => {
        try {
          const material = await createMaterial(proto, { loadCode: loader });
          return { kind: proto.kind, material, error: null as string | null };
        } catch (error) {
          return { kind: proto.kind, material: null as Material | null, error: messageOf(error) };
        }
      }),
    ).then((results) => {
      if (!alive) return;
      const materials = new Map<string, Material>();
      const errors = new Map<string, string>();
      for (const item of results) {
        if (item.material !== null) materials.set(item.kind, item.material);
        if (item.error !== null) errors.set(item.kind, item.error);
      }
      setState((prev) => ({ materials, errors, loading: new Set(), version: prev.version + 1 }));
    });
    return () => {
      alive = false;
    };
    // codeProtos 由 signature 覆盖；这里按 signature 触发重载，避免 prototypes 数组身份抖动导致重复加载。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  return state;
}
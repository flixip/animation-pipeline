// 绘画区程序化实例的对象状态：从 proto.json 的 placement 读入、本地预览、松手/提交时写盘。
import { useCallback, useEffect, useState } from 'react';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import { CODE_OBJECT_FIELDS, DEFAULT_CODE_OBJECT, clampObjectField } from './paint-code-object.ts';
import type { PaintCodeObjectState } from './paint-code-object.ts';
import { writeCodePlacement } from './code-proto-writer.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;

const sameObject = (a: PaintCodeObjectState, b: PaintCodeObjectState): boolean =>
  a.x === b.x && a.y === b.y && a.rot === b.rot && a.scale === b.scale;

function objectOfProto(proto: CodeProto | null): PaintCodeObjectState {
  const saved = proto?.placement;
  return saved === undefined
    ? DEFAULT_CODE_OBJECT
    : { x: saved.x, y: saved.y, rot: saved.rot, scale: saved.scale };
}

function clampObject(next: PaintCodeObjectState): PaintCodeObjectState {
  const out = { ...next };
  for (const field of CODE_OBJECT_FIELDS) out[field.id] = clampObjectField(field, next[field.id]);
  return out;
}

/** 写盘值收口：x/y 两位小数，rot 两位，scale 三位，避免拖拽后的长浮点写进 proto.json。 */
function roundObject(next: PaintCodeObjectState): PaintCodeObjectState {
  return {
    x: Math.round(next.x * 100) / 100,
    y: Math.round(next.y * 100) / 100,
    rot: Math.round(next.rot * 100) / 100,
    scale: Math.round(next.scale * 1000) / 1000,
  };
}

export function usePaintCodeObject(proto: CodeProto | null, root: string | null) {
  const [object, setObject] = useState<PaintCodeObjectState>(() => objectOfProto(proto));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saved = proto?.placement;

  useEffect(() => {
    setObject((prev) => {
      const next = objectOfProto(proto);
      return sameObject(prev, next) ? prev : next;
    });
  }, [proto?.kind, root, saved?.x, saved?.y, saved?.rot, saved?.scale]);

  const previewObject = useCallback((next: PaintCodeObjectState): void => {
    setObject(clampObject(next));
  }, []);

  const commitObject = useCallback(async (next: PaintCodeObjectState): Promise<void> => {
    if (proto === null) return;
    const value = roundObject(clampObject(next));
    const prev = objectOfProto(proto);
    setObject(value);
    if (sameObject(prev, value)) return;
    const ok = await writeCodePlacement(proto.kind, value, setError, setSaving);
    if (!ok) setObject(prev);
  }, [proto]);

  const resetObject = useCallback(async (): Promise<void> => {
    await commitObject(DEFAULT_CODE_OBJECT);
  }, [commitObject]);

  const setObjectField = useCallback((id: keyof PaintCodeObjectState, value: number): void => {
    const field = CODE_OBJECT_FIELDS.find((item) => item.id === id);
    if (field === undefined) return;
    setObject((prev) => ({ ...prev, [id]: clampObjectField(field, value) }));
  }, []);

  return {
    object, previewObject, commitObject, resetObject, setObjectField,
    objectSaving: saving, objectError: error,
  };
}
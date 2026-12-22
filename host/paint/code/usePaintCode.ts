// 绘画区程序化实例的会话态：加载 Material、属性现值、拖拽绑定、动作试播（委托给 playback 子 hook）。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { PropertyBinding } from '../../../contract/types.ts';
import { targetOf } from '../../open-project.ts';
import { useCodeMaterials } from '../../hooks/useCodeMaterials.ts';
import { applyDragBinding, clampPropertyValue, resolvePropertyDefaults } from '../../../runtime/action-wrap.ts';
import { useCodeCustomActions } from './useCodeCustomActions.ts';
import { usePaintCodePlayback } from './usePaintCodePlayback.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;
type DragBinding = Extract<PropertyBinding, { event: 'drag' }>;

export function usePaintCode(proto: CodeProto | null, root: string | null, fpsInput: number) {
  const fps = Number.isFinite(fpsInput) && fpsInput > 0 ? fpsInput : 30;
  const target = useMemo(() => targetOf(root), [root]);
  const prototypes = useMemo(() => (proto === null ? [] : [proto]), [proto]);
  const loaded = useCodeMaterials(prototypes, target);
  const material = proto === null ? null : loaded.materials.get(proto.kind) ?? null;
  const loading = proto !== null && loaded.loading.has(proto.kind);
  const loadError = proto === null ? null : loaded.errors.get(proto.kind) ?? null;
  const [props, setProps] = useState<Readonly<Record<string, number>>>({});
  const propsRef = useRef(props);
  propsRef.current = props;
  const loadedKey = useRef<string | null>(null);
  const play = usePaintCodePlayback(material, fps, propsRef, setProps);
  const custom = useCodeCustomActions(proto, material);

  useEffect(() => {
    if (material === null) {
      loadedKey.current = null;
      setProps({});
      return;
    }
    const key = `${root ?? ''}|${material.kind}`;
    if (loadedKey.current === key) {
      // 同一素材只因 customActions 等元数据重载：保留当前预览值，别把拖过的属性打回默认。
      setProps((prev) => resolvePropertyDefaults(material.properties, prev));
      return;
    }
    loadedKey.current = key;
    setProps(resolvePropertyDefaults(material.properties));
  }, [material, root]);

  const applyProps = useCallback((next: Readonly<Record<string, number>>): void => {
    propsRef.current = next;
    setProps(next);
  }, []);

  const bindings = useMemo(() => {
    const drag = material?.bindings.find((item): item is DragBinding => item.event === 'drag') ?? null;
    const click = material?.bindings.find((item) => item.event === 'click');
    return { drag, clickAction: click?.event === 'click' ? click.action : null };
  }, [material]);

  const setProp = useCallback((id: string, value: number) => {
    const spec = material?.properties[id];
    if (spec === undefined || !spec.writable) return;
    play.cancelPlayback();
    play.setNotice(null);
    applyProps({ ...propsRef.current, [id]: clampPropertyValue(spec, value) });
  }, [material, play, applyProps]);

  const dragBy = useCallback((dx: number, dy: number) => {
    if (material === null || bindings.drag === null) return;
    play.cancelPlayback();
    applyProps(applyDragBinding(bindings.drag, propsRef.current, dx, dy, material.properties));
  }, [material, bindings.drag, play, applyProps]);

  const triggerClick = useCallback(() => {
    if (bindings.clickAction !== null) play.trigger(bindings.clickAction);
  }, [bindings.clickAction, play]);

  const resetProps = useCallback(() => {
    if (material === null) return;
    play.cancelPlayback();
    play.resetDurations();
    play.setNotice(null);
    applyProps(resolvePropertyDefaults(material.properties));
  }, [material, play, applyProps]);

  return {
    material, loading, loadError, props, fps,
    dragBinding: bindings.drag, clickAction: bindings.clickAction,
    hasDrag: bindings.drag !== null, hasClickAction: bindings.clickAction !== null,
    playback: play.playback, durations: play.durations, notice: play.notice,
    setProp, dragBy, trigger: play.trigger, triggerClick, resetProps,
    setActionDur: play.setActionDur, frameCountOf: play.frameCountOf,
    saving: custom.saving, actionError: custom.actionError, clearActionError: custom.clearActionError,
    saveCustomAction: custom.saveCustomAction, deleteCustomAction: custom.deleteCustomAction,
  };
}

export type PaintCodeState = ReturnType<typeof usePaintCode>;
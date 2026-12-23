// 绘画区程序化实例的会话态：加载 Material、属性现值、事件时计算绑定、动作试播（委托给 playback 子 hook）。
import { useCallback, useMemo } from 'react';
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { ActionParams } from '../../../contract/types.ts';
import { targetOf } from '../../open-project.ts';
import { useCodeMaterials } from '../../hooks/useCodeMaterials.ts';
import { clampPropertyValue, resolveActionParams, resolvePropertyDefaults } from '../../../runtime/action-wrap.ts';
import { useCodeCustomActions } from './useCodeCustomActions.ts';
import { usePaintCodeInteraction } from './usePaintCodeInteraction.ts';
import { usePaintCodeObject } from './usePaintCodeObject.ts';
import { usePaintCodeOps } from './usePaintCodeOps.ts';
import { usePaintCodePlayback } from './usePaintCodePlayback.ts';
import { usePaintCodeSession } from './usePaintCodeSession.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function usePaintCode(proto: CodeProto | null, root: string | null, fpsInput: number) {
  const fps = Number.isFinite(fpsInput) && fpsInput > 0 ? fpsInput : 30;
  const target = useMemo(() => targetOf(root), [root]);
  const prototypes = useMemo(() => (proto === null ? [] : [proto]), [proto]);
  const loaded = useCodeMaterials(prototypes, target);
  const material = proto === null ? null : loaded.materials.get(proto.kind) ?? null;
  const loading = proto !== null && loaded.loading.has(proto.kind);
  const loadError = proto === null ? null : loaded.errors.get(proto.kind) ?? null;
  const session = usePaintCodeSession(material, root);
  const object = usePaintCodeObject(proto, root);
  const play = usePaintCodePlayback(material, fps, session.propsRef, session.applyProps);
  const custom = useCodeCustomActions(proto, material);

  const trigger = useCallback((actionId: string, params?: ActionParams): void => {
    if (material === null) return;
    const action = material.actions.find((item) => item.id === actionId);
    if (action === undefined) {
      play.trigger(actionId);
      return;
    }
    try {
      const resolved = resolveActionParams(action, params);
      if (action.params !== undefined) session.setBoundaryState(resolved);
      play.trigger(actionId, resolved);
    } catch (error) {
      play.setNotice(errorText(error));
    }
  }, [material, play, session.setBoundaryState]);

  const setProp = useCallback((id: string, value: number) => {
    const spec = material?.properties[id];
    if (spec === undefined || !spec.writable) return;
    play.cancelPlayback();
    play.setNotice(null);
    session.applyProps({ ...session.propsRef.current, [id]: clampPropertyValue(spec, value) });
  }, [material, play, session.applyProps, session.propsRef]);

  const ops = usePaintCodeOps({
    material,
    propsRef: session.propsRef,
    boundaryRef: session.boundaryRef,
    applyProps: session.applyProps,
    cancelPlayback: play.cancelPlayback,
    setNotice: play.setNotice,
    trigger,
  });

  const resetProps = useCallback(() => {
    if (material === null) return;
    play.cancelPlayback();
    play.resetDurations();
    play.setNotice(null);
    session.setBoundaryState({});
    session.applyProps(resolvePropertyDefaults(material.properties));
  }, [material, play, session.applyProps, session.setBoundaryState]);

  const available = useMemo(() => ({ click: ops.hasClickAction, drag: ops.hasDrag, wheel: ops.hasWheel }),
    [ops.hasClickAction, ops.hasDrag, ops.hasWheel]);
  const interaction = usePaintCodeInteraction(proto?.kind ?? null, available);

  return {
    material, loading, loadError, props: session.props, state: session.boundary, fps,
    object: object.object, previewObject: object.previewObject, commitObject: object.commitObject,
    setObjectField: object.setObjectField, resetObject: object.resetObject,
    objectSaving: object.objectSaving, objectError: object.objectError,
    selected: interaction.selected, eventModes: interaction.modes,
    selectInstance: interaction.select, clearSelection: interaction.clear, toggleEvent: interaction.toggle,
    ...ops,
    playback: play.playback, durations: play.durations, notice: play.notice,
    setProp, trigger, resetProps, cancelPlayback: play.cancelPlayback,
    setActionDur: play.setActionDur, frameCountOf: play.frameCountOf,
    saving: custom.saving, actionError: custom.actionError, clearActionError: custom.clearActionError,
    saveCustomAction: custom.saveCustomAction, deleteCustomAction: custom.deleteCustomAction,
  };
}

export type PaintCodeState = ReturnType<typeof usePaintCode>;
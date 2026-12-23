// 绘画区程序化实例的事件分派：drag / wheel 当场写属性，click 当场命中后触发（带参数的）动作。
import { useCallback, useMemo } from 'react';
import type {
  ActionParams,
  ClickEventInput,
  DragEventInput,
  Material,
  PropertyBinding,
  WheelEventInput,
} from '../../../contract/types.ts';
import { applyDragBinding } from '../../../runtime/action-wrap.ts';
import { applyEventBinding, resolveClickBinding } from '../../../runtime/code-bindings.ts';

type DragBinding = Extract<PropertyBinding, { event: 'drag' }>;
type WheelBinding = Extract<PropertyBinding, { event: 'wheel' }>;
type ClickBinding = Extract<PropertyBinding, { event: 'click' }>;

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const localBox = (w: number, h: number) => ({ x: 0, y: 0, w, h });

interface OpsInput {
  readonly material: Material | null;
  readonly propsRef: { readonly current: Readonly<Record<string, number>> };
  readonly boundaryRef: { readonly current: ActionParams };
  readonly applyProps: (next: Readonly<Record<string, number>>) => void;
  readonly cancelPlayback: () => void;
  readonly setNotice: (message: string | null) => void;
  readonly trigger: (actionId: string, params?: ActionParams) => void;
}

export function usePaintCodeOps(input: OpsInput) {
  const { material, propsRef, boundaryRef, applyProps, cancelPlayback, setNotice, trigger } = input;
  const bindings = useMemo(() => ({
    drag: material?.bindings.find((item): item is DragBinding => item.event === 'drag') ?? null,
    wheel: material?.bindings.find((item): item is WheelBinding => item.event === 'wheel') ?? null,
    click: material?.bindings.find((item): item is ClickBinding => item.event === 'click') ?? null,
  }), [material]);
  const bindingCtx = useCallback((w: number, h: number) => ({
    props: propsRef.current,
    box: localBox(w, h),
    state: boundaryRef.current,
  }), [propsRef, boundaryRef]);

  const dragBy = useCallback((event: DragEventInput): void => {
    if (material === null || bindings.drag === null) return;
    cancelPlayback();
    try {
      const ctx = bindingCtx(event.w, event.h);
      applyProps('apply' in bindings.drag
        ? applyEventBinding(bindings.drag, event, ctx, material.properties)
        : applyDragBinding(bindings.drag, propsRef.current, event.dx, event.dy, material.properties));
    } catch (error) {
      setNotice(errorText(error));
    }
  }, [material, bindings.drag, cancelPlayback, applyProps, bindingCtx, propsRef, setNotice]);

  const wheelBy = useCallback((event: WheelEventInput): void => {
    if (material === null || bindings.wheel === null) return;
    cancelPlayback();
    try {
      applyProps(applyEventBinding(bindings.wheel, event, bindingCtx(event.w, event.h), material.properties));
    } catch (error) {
      setNotice(errorText(error));
    }
  }, [material, bindings.wheel, cancelPlayback, applyProps, bindingCtx, setNotice]);

  const clickAt = useCallback((event: ClickEventInput): void => {
    if (bindings.click === null) return;
    if ('resolve' in bindings.click) {
      try {
        const hit = resolveClickBinding(bindings.click, event, bindingCtx(event.w, event.h));
        if (hit !== null) trigger(hit.action, hit.params);
      } catch (error) {
        setNotice(errorText(error));
      }
      return;
    }
    trigger(bindings.click.action);
  }, [bindings.click, bindingCtx, trigger, setNotice]);

  const clickAction = bindings.click !== null && 'action' in bindings.click ? bindings.click.action : null;
  return {
    dragBinding: bindings.drag, wheelBinding: bindings.wheel, clickBinding: bindings.click, clickAction,
    hasDrag: bindings.drag !== null, hasWheel: bindings.wheel !== null, hasClickAction: bindings.click !== null,
    dragBy, wheelBy, clickAt,
  };
}
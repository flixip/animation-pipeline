// 绘画区程序化实例的右栏坞：基础属性 / 对象状态 / 动作 / 操作提示四张独立可关的 dock。
// 面板只认 Material.properties / bindings / actions，不认识具体素材。
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { PropertySpec } from '../../../contract/types.ts';
import { DockFrame } from '../../components/dock/DockFrame.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { NumField } from '../../clip/NumField.tsx';
import { PaintCodeActions } from './PaintCodeActions.tsx';
import { CODE_FRAME_H, CODE_FRAME_W, CODE_OBJECT_FIELDS } from './paint-code-object.ts';
import type { PaintCodeObjectState } from './paint-code-object.ts';
import type { PaintCodeState } from './usePaintCode.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;

function PropRow({ id, spec, code }: { readonly id: string; readonly spec: PropertySpec; readonly code: PaintCodeState }) {
  const value = code.props[id] ?? spec.default;
  const set = (next: number): true => {
    code.setProp(id, next);
    return true;
  };
  return (
    <Field label={spec.label}>
      <NumField
        testId={`code-prop-${id}`}
        value={value}
        step={spec.step ?? 1}
        min={spec.min}
        max={spec.max}
        disabled={!spec.writable || code.playback !== null}
        onPreview={(next) => code.setProp(id, next)}
        onCommit={set}
      />
    </Field>
  );
}

function ObjectStateDock({ code }: { readonly code: PaintCodeState }) {
  return (
    <div data-testid="code-object">
      <p className="note code-object-note">
        非事件关联的基础变换：决定实例摆在哪、怎么转、多大；画布沿用几何实例视口，能看见 1920×1080 画框、背景网格与实例 bbox（透明处露出背景）。仅本页预览，不写盘。
      </p>
      {CODE_OBJECT_FIELDS.map((field) => (
        <Field key={field.id} label={`${field.label}（${field.unit}）`}>
          <NumField
            testId={`code-object-${field.id}`}
            value={code.object[field.id]}
            step={field.step}
            min={field.min}
            max={field.max}
            onPreview={(next) => code.setObjectField(field.id as keyof PaintCodeObjectState, next)}
            onCommit={(next) => { code.setObjectField(field.id as keyof PaintCodeObjectState, next); return true; }}
          />
        </Field>
      ))}
      <div className="code-reset-row">
        <span className="muted">画幅 {CODE_FRAME_W}×{CODE_FRAME_H} · 中心默认 {CODE_FRAME_W / 2},{CODE_FRAME_H / 2}</span>
        <button type="button" className="code-reset-btn" data-testid="code-object-reset" onClick={code.resetObject}>复位对象状态</button>
      </div>
    </div>
  );
}

function BindingHints({ proto, code }: { readonly proto: CodeProto; readonly code: PaintCodeState }) {
  const hints: string[] = [];
  if (code.dragBinding !== null) {
    if ('props' in code.dragBinding) {
      const labels = Object.keys(code.dragBinding.props).map((id) => code.material?.properties[id]?.label ?? id);
      hints.push(`拖动方块 → 改 ${labels.join(' / ')}`);
    } else {
      hints.push('拖动 → 素材代码当场计算属性');
    }
  }
  if (code.wheelBinding !== null) hints.push('滚轮在实例 bbox 内 → 素材代码当场计算属性；bbox 外滚轮 → 缩放画布视图');
  const click = code.clickBinding;
  if (click !== null) {
    if ('action' in click) {
      const action = code.material?.actions.find((item) => item.id === click.action);
      hints.push(`点击方块 → 触发「${action?.label ?? click.action}」`);
    } else {
      hints.push('点击 → 素材代码当场命中并解析要触发的动作');
    }
  }
  if (hints.length === 0) {
    hints.push('这份素材没有声明拖拽 / 滚轮 / 点击绑定：只能在上面的属性面板里调。');
  }
  return (
    <div className="code-hints" data-testid="code-bindings">
      {hints.map((line) => <p key={line} className="note">{line}</p>)}
      <p className="note">画布：滚轮缩放 · 空格+左键 / 中键平移 · 双击适配；素材：{proto.kind} · 属性调参只在本页预览；自定义包装保存到 proto.json。</p>
    </div>
  );
}

export function PaintCodeDock({ proto, code }: { readonly proto: CodeProto; readonly code: PaintCodeState | null }) {
  if (code === null) return null;
  const material = code.material;
  const props = material === null
    ? []
    : Object.entries(material.properties).filter(([, spec]) => spec.exposed);
  const actions = material?.actions ?? [];
  const legacyPlain = material !== null && props.length === 0 && actions.length === 0 && material.bindings.length === 0;
  const status = code.loadError ?? (material === null ? `正在加载 ${proto.file} …` : null);
  return (
    <>
      <DockFrame id="code-base" title="基础属性" summary={proto.kind}>
        {status !== null ? <p className="note bad" data-testid="code-load-status">{status}</p> : null}
        {code.notice !== null ? <p className="note bad" data-testid="code-notice">{code.notice}</p> : null}
        {legacyPlain ? (
          <>
            <p className="note" data-testid="code-legacy-note">
              这份素材只声明了旧式自绘契约，没有连续属性 / 事件绑定 / 动作包装：本页只能静态预览，拖不动也点不出动作；请切到左侧带控制面的程序化素材（如 cube-pilot）。
            </p>
            <p className="note">素材：{proto.kind} · 本页只做静态预览，不写盘。</p>
          </>
        ) : null}
        {material === null || legacyPlain ? null : (
          <>
            <div data-testid="code-properties">
              {props.length === 0 ? <p className="note">没有外显的连续属性。</p> : null}
              {props.map(([id, spec]) => <PropRow key={id} id={id} spec={spec} code={code} />)}
            </div>
            <div className="code-reset-row">
              <button type="button" className="code-reset-btn" data-testid="code-reset" onClick={code.resetProps}>复位属性与时长</button>
            </div>
          </>
        )}
      </DockFrame>
      <DockFrame id="code-object" title="对象状态">
        <ObjectStateDock code={code} />
      </DockFrame>
      {material !== null && !legacyPlain ? (
        <>
          <DockFrame id="code-actions" title="动作">
            <PaintCodeActions proto={proto} code={code} material={material} />
          </DockFrame>
          <DockFrame id="code-hints" title="操作提示">
            <BindingHints proto={proto} code={code} />
          </DockFrame>
        </>
      ) : null}
    </>
  );
}
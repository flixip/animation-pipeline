// 绘画区右栏「程序化实例」坞：连续属性面板 + 动作分区 + 绑定提示。
// 面板只认 Material.properties / bindings / actions，不认识具体素材。
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { PropertySpec } from '../../../contract/types.ts';
import { DockFrame } from '../../components/dock/DockFrame.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { NumField } from '../../clip/NumField.tsx';
import { PaintCodeActions } from './PaintCodeActions.tsx';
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
  if (code.wheelBinding !== null) hints.push('滚轮 → 素材代码当场计算属性（指针位置参与换算）');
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
      <p className="note">素材：{proto.kind} · 属性调参只在本页预览；自定义包装保存到 proto.json。</p>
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
    <DockFrame id="shape" title="程序化实例" summary={proto.kind}>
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
          <PaintCodeActions proto={proto} code={code} material={material} />
          <div className="code-reset-row">
            <button type="button" className="code-reset-btn" data-testid="code-reset" onClick={code.resetProps}>复位属性与时长</button>
          </div>
          <BindingHints proto={proto} code={code} />
        </>
      )}
    </DockFrame>
  );
}
// 绘画区程序化实例的右坞：对象 / 属性 / 创建动作 / 动作 / 事件五张独立可关的浮层 dock。
// 属性只在「属性」dock 编辑；「创建动作」dock 记录属性 dock 当前状态，不再写第二份属性。
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { Material, PropertySpec } from '../../../contract/types.ts';
import { clampPropertyValue, resolvePropertyDefaults } from '../../../runtime/action-wrap.ts';
import { DockFrame } from '../../components/dock/DockFrame.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { NumField } from '../../clip/NumField.tsx';
import { PaintCodeActionEditor } from './PaintCodeActionEditor.tsx';
import { PaintCodeActions } from './PaintCodeActions.tsx';
import { CODE_OBJECT_FIELDS } from './paint-code-object.ts';
import type { PaintCodeObjectState } from './paint-code-object.ts';
import { usePaintCodeActionDraft } from './usePaintCodeActionDraft.ts';
import type { PaintCodeActionDraft } from './usePaintCodeActionDraft.ts';
import type { PaintCodeState } from './usePaintCode.ts';
import type { CodePointerEvent } from './usePaintCodeInteraction.ts';
import type { PaintDockLayout } from '../docks/dock-layout.ts';

type CodeProto = Extract<Prototype, { engine: 'code' }>;

interface PropRowProps {
  readonly id: string;
  readonly spec: PropertySpec;
  readonly code: PaintCodeState;
  readonly onLive: (values: Readonly<Record<string, number>>) => void;
}

function PropRow({ id, spec, code, onLive }: PropRowProps) {
  const value = code.props[id] ?? spec.default;
  const live = (next: number): void => {
    const clamped = clampPropertyValue(spec, next);
    code.setProp(id, clamped);
    onLive({ [id]: clamped });
  };
  return (
    <Field label={spec.label}>
      <NumField
        testId={`code-prop-${id}`}
        value={value}
        step={spec.step ?? 1}
        min={spec.min}
        max={spec.max}
        disabled={!spec.writable || code.playback !== null || !code.selected}
        onPreview={live}
        onCommit={(next) => { live(next); return true; }}
      />
    </Field>
  );
}

function EventToggles({ code }: { readonly code: PaintCodeState }) {
  const events: readonly { id: CodePointerEvent; label: string; available: boolean }[] = [
    { id: 'click', label: '点击', available: code.hasClickAction },
    { id: 'drag', label: '拖拽', available: code.hasDrag },
    { id: 'wheel', label: '滚轮', available: code.hasWheel },
  ];
  const available = events.filter((item) => item.available);
  return (
    <div className="code-event-section" data-testid="code-events">
      <div className="code-event-head">
        <strong>鼠标事件</strong>
        <span className="muted">{code.selected ? 'bbox 内生效' : '先选中实例'}</span>
      </div>
      {available.length === 0 ? (
        <p className="note">素材没有声明鼠标事件绑定。</p>
      ) : (
        <div className="code-event-row">
          {available.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`code-event-btn${code.eventModes[item.id] ? ' is-on' : ''}`}
              data-testid={`code-event-${item.id}`}
              aria-pressed={code.eventModes[item.id]}
              disabled={!code.selected}
              onClick={() => code.toggleEvent(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ObjectStateDock({ code }: { readonly code: PaintCodeState }) {
  return (
    <div data-testid="code-object">
      {CODE_OBJECT_FIELDS.map((field) => (
        <Field key={field.id} label={`${field.label}（${field.unit}）`}>
          <NumField
            testId={`code-object-${field.id}`}
            value={code.object[field.id]}
            step={field.step}
            min={field.min}
            max={field.max}
            disabled={!code.selected}
            onPreview={(next) => code.setObjectField(field.id as keyof PaintCodeObjectState, next)}
            onCommit={(next) => {
              const value: PaintCodeObjectState = { ...code.object, [field.id]: next };
              void code.commitObject(value);
              return true;
            }}
          />
        </Field>
      ))}
      <div className="code-reset-row">
        <button
          type="button"
          className="code-reset-btn"
          data-testid="code-object-reset"
          disabled={!code.selected || code.objectSaving}
          onClick={() => { void code.resetObject(); }}
        >
          复位
        </button>
      </div>
      {code.objectError !== null ? <p className="note bad" data-testid="code-object-error">{code.objectError}</p> : null}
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
    hints.push('这份素材没有声明拖拽 / 滚轮 / 点击绑定：只能在属性面板里调数值。');
  }
  return (
    <div className="code-hints" data-testid="code-bindings">
      <p className="note">先点选实例，再在本面板勾选 点击 / 拖拽 / 滚轮 才把对应鼠标事件交给素材；未开启时画布只做选中与 bbox 变换。</p>
      {hints.map((line) => <p key={line} className="note">{line}</p>)}
      <p className="note">画布：滚轮缩放 · 空格+左键 / 中键平移 · 双击适配；素材：{proto.kind} · 对象 placement 与自定义包装都保存到 proto.json。</p>
    </div>
  );
}

interface PropertyDockProps {
  readonly proto: CodeProto;
  readonly code: PaintCodeState;
  readonly props: readonly (readonly [string, PropertySpec])[];
  readonly status: string | null;
  readonly legacyPlain: boolean;
  readonly onLive: (values: Readonly<Record<string, number>>) => void;
  readonly onReset: () => void;
}

function CodePropertyDock({ proto, code, props, status, legacyPlain, onLive, onReset }: PropertyDockProps) {
  return (
    <DockFrame id="code-base" title="属性" summary={proto.kind}>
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
      {code.material === null || legacyPlain ? null : (
        <>
          {!code.selected ? (
            <p className="note code-select-hint" data-testid="code-base-hint">先点击画布中的实例 bbox 选中，再调属性。</p>
          ) : null}
          <div data-testid="code-properties">
            {props.length === 0 ? <p className="note">没有外显的连续属性。</p> : null}
            {props.map(([id, spec]) => <PropRow key={id} id={id} spec={spec} code={code} onLive={onLive} />)}
          </div>
          <div className="code-reset-row">
            <button
              type="button"
              className="code-reset-btn"
              data-testid="code-reset"
              disabled={!code.selected || code.playback !== null}
              onClick={onReset}
            >
              复位属性与时长
            </button>
          </div>
        </>
      )}
    </DockFrame>
  );
}

interface CreateDockProps {
  readonly material: Material | null;
  readonly code: PaintCodeState;
  readonly draft: PaintCodeActionDraft;
}

function CodeCreateDock({ material, code, draft }: CreateDockProps) {
  const editing = draft.editing;
  const state = draft.state;
  if (material === null || editing === null || state === null) return null;
  return (
    <DockFrame id="code-create" title={draft.title} summary={editing.id}>
      {draft.open ? (
        <PaintCodeActionEditor
          key={`${editing.id}:${editing.initial === null ? 'new' : 'edit'}`}
          id={editing.id}
          initial={editing.initial}
          material={material}
          code={code}
          state={state}
          dispatch={draft.dispatch}
          onDone={draft.close}
        />
      ) : null}
    </DockFrame>
  );
}

interface BodyProps {
  readonly proto: CodeProto;
  readonly code: PaintCodeState;
  readonly layout: PaintDockLayout;
}

function PaintCodeDockBody({ proto, code, layout }: BodyProps) {
  const material = code.material;
  const draft = usePaintCodeActionDraft(proto, material, code, layout);
  const props = material === null
    ? []
    : Object.entries(material.properties).filter(([, spec]) => spec.exposed);
  const actions = material?.actions ?? [];
  const legacyPlain = material !== null && props.length === 0 && actions.length === 0 && material.bindings.length === 0;
  const status = code.loadError ?? (material === null ? `正在加载 ${proto.file} …` : null);
  const resetProps = (): void => {
    code.resetProps();
    if (material !== null) draft.syncLive(resolvePropertyDefaults(material.properties));
  };
  return (
    <>
      <DockFrame id="code-object" title="对象">
        <ObjectStateDock code={code} />
      </DockFrame>
      <CodePropertyDock
        proto={proto}
        code={code}
        props={props}
        status={status}
        legacyPlain={legacyPlain}
        onLive={draft.syncLive}
        onReset={resetProps}
      />
      <CodeCreateDock material={material} code={code} draft={draft} />
      {material !== null && !legacyPlain ? (
        <>
          <DockFrame id="code-actions" title="动作">
            <PaintCodeActions
              proto={proto}
              code={code}
              material={material}
              onNew={draft.openNew}
              onEdit={draft.openEdit}
              onDeleted={draft.forget}
            />
          </DockFrame>
          <DockFrame id="code-events" title="事件">
            <EventToggles code={code} />
            <BindingHints proto={proto} code={code} />
          </DockFrame>
        </>
      ) : null}
    </>
  );
}

export function PaintCodeDock({ proto, code, layout }: {
  readonly proto: CodeProto;
  readonly code: PaintCodeState | null;
  readonly layout: PaintDockLayout;
}) {
  if (code === null) return null;
  return <PaintCodeDockBody proto={proto} code={code} layout={layout} />;
}
// 绘画区程序化实例的右坞：对象（视窗）/ 属性（属性 + 动作 / 事件分区）/ 动作（新建、编辑入口与编辑器）。
// 属性只在「属性」dock 编辑；动作 dock 记录属性 dock 当前状态，不再写第二份属性。
import type { Prototype } from '../../../contract/schema/prototype.ts';
import type { PropertySpec } from '../../../contract/types.ts';
import { clampPropertyValue, resolvePropertyDefaults } from '../../../runtime/action-wrap.ts';
import { DockFrame } from '../../components/dock/DockFrame.tsx';
import { DockSection } from '../../components/dock/DockSection.tsx';
import { Field } from '../../components/ui/Field.tsx';
import { NumField } from '../../clip/NumField.tsx';
import { PaintCodeActionDock } from './PaintCodeActionDock.tsx';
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

function eventCountOf(code: PaintCodeState): number {
  return [code.hasClickAction, code.hasDrag, code.hasWheel].filter(Boolean).length;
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

function bindingLines(code: PaintCodeState): string[] {
  const lines: string[] = [];
  if (code.dragBinding !== null) {
    if ('props' in code.dragBinding) {
      const labels = Object.keys(code.dragBinding.props).map((id) => code.material?.properties[id]?.label ?? id);
      lines.push(`拖动方块 → 改 ${labels.join(' / ')}`);
    } else {
      lines.push('拖动 → 素材代码当场计算属性');
    }
  }
  if (code.wheelBinding !== null) lines.push('滚轮在实例 bbox 内 → 素材代码当场计算属性；bbox 外滚轮 → 缩放画布视图');
  const click = code.clickBinding;
  if (click !== null) {
    if ('action' in click) {
      const action = code.material?.actions.find((item) => item.id === click.action);
      lines.push(`点击方块 → 触发「${action?.label ?? click.action}」`);
    } else {
      lines.push('点击 → 素材代码当场命中并解析要触发的动作');
    }
  }
  return lines;
}

function eventsHelp(code: PaintCodeState): string {
  const lines = bindingLines(code);
  const body = lines.length > 0 ? lines.join('；') : '这份素材没有声明拖拽 / 滚轮 / 点击绑定：只能在属性面板里调数值';
  return `先点选实例，再在这里勾选 点击 / 拖拽 / 滚轮 才把对应鼠标事件交给素材；未开启时画布只做选中与 bbox 变换。${body}。`;
}

interface PropertyDockProps {
  readonly proto: CodeProto;
  readonly code: PaintCodeState;
  readonly props: readonly (readonly [string, PropertySpec])[];
  readonly status: string | null;
  readonly legacyPlain: boolean;
  readonly draft: PaintCodeActionDraft;
  readonly onReset: () => void;
}

function CodePropertyDock({ proto, code, props, status, legacyPlain, draft, onReset }: PropertyDockProps) {
  const material = code.material;
  const headerHelp = legacyPlain
    ? '旧式静态素材：只能静态预览，不写盘。'
    : (code.selected
      ? '调当前实例的连续属性；动作关键帧记录这里当前全部属性，属性只在本 dock 编辑。'
      : '先点击画布中的实例 bbox 选中，再调属性。');
  const legacyHelp = '这份素材只声明了旧式自绘契约，没有连续属性 / 事件绑定 / 动作包装：本页只能静态预览，拖不动也点不出动作；请切到左侧带控制面的程序化素材（如 cube-pilot）。';
  return (
    <DockFrame id="code-base" title="属性" summary={proto.kind} help={headerHelp}>
      {status !== null ? <p className="note bad" data-testid="code-load-status">{status}</p> : null}
      {code.notice !== null ? <p className="note bad" data-testid="code-notice">{code.notice}</p> : null}
      {legacyPlain ? <p className="note" data-testid="code-legacy-note">旧式静态素材：仅静态预览，不写盘。</p> : null}
      {material === null || legacyPlain ? null : (
        <>
          <div data-testid="code-properties">
            {props.length === 0 ? <p className="note">没有外显的连续属性。</p> : null}
            {props.map(([id, spec]) => <PropRow key={id} id={id} spec={spec} code={code} onLive={draft.syncLive} />)}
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
          <DockSection
            title="动作"
            count={material.actions.length}
            help="点动作按钮展开时长 / 参数 / 帧数；点右下角「播放」才试播。自定义包装可编辑 / 删除，新建与编辑入口在顶部「动作」dock。"
            defaultOpen={false}
            testId="code-prop-actions"
          >
            <PaintCodeActions
              proto={proto}
              code={code}
              material={material}
              onEdit={draft.openEdit}
              onDeleted={draft.forget}
            />
          </DockSection>
          <DockSection title="事件" count={eventCountOf(code)} help={eventsHelp(code)} defaultOpen={false} testId="code-prop-events">
            <EventToggles code={code} />
          </DockSection>
        </>
      )}
      <DockSection title="帮助" defaultOpen={false} testId="code-prop-help" className="paint-help">
        {legacyPlain ? <p className="note">{legacyHelp}</p> : null}
        <p className="note">画布：滚轮缩放 · 空格+左键 / 中键平移 · 双击适配。</p>
        <p className="note">素材：{proto.kind} · 对象 placement 与自定义包装都保存到 proto.json。</p>
      </DockSection>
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
        draft={draft}
        onReset={resetProps}
      />
      {material !== null && !legacyPlain ? (
        <PaintCodeActionDock proto={proto} material={material} code={code} draft={draft} />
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
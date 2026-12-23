// 包装编辑器内的单段 block 时间轴：和剪辑区同一种形式——上方刻度横条 + 时针，下方一个存在块。
// 关键帧是全局帧：每一颗菱形记录该时刻全部连续属性的状态快照，没有分属性轨道。
import { useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { TICK_CANDIDATES, ticksOf } from '../../clip/clip-scale.ts';
import { shortLabelOf } from './paint-code-action-model.ts';
import type { FrameDraft, PropEntry } from './paint-code-action-model.ts';

interface Props {
  readonly name: string;
  readonly dur: number;
  readonly fps: number;
  readonly playhead: number;
  readonly selectedFrameId: string | null;
  readonly frames: readonly FrameDraft[];
  readonly props: readonly PropEntry[];
  readonly onSeek: (t: number) => void;
  readonly onSelectFrame: (frameId: string) => void;
  readonly onMoveFrame: (frameId: string, t: number) => void;
}

const pct = (t: number, dur: number): number => Math.min(100, Math.max(0, (t / Math.max(0.001, dur)) * 100));
const timeText = (t: number): string => (Math.abs(t - Math.round(t)) < 1e-6 ? String(Math.round(t)) : String(Math.round(t * 100) / 100));

function barTime(clientX: number, rect: DOMRect, dur: number): number {
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
  return Math.round(ratio * dur * 1000) / 1000;
}

function tickStepForDuration(dur: number): number {
  const step = TICK_CANDIDATES.find((item) => dur / item <= 3);
  return step ?? Math.max(1, Math.ceil(dur / 3));
}

function frameTitle(frame: FrameDraft, props: readonly PropEntry[]): string {
  const values = props.map(([id, spec]) => {
    const unit = spec.unit === undefined ? '' : ` ${spec.unit}`;
    return `${shortLabelOf(spec)} ${frame.values[id] ?? '-'}${unit}`;
  });
  return `${timeText(frame.t)}s · ${values.join(' / ')}（拖动改时间）`;
}

interface KeyProps {
  readonly frame: FrameDraft;
  readonly index: number;
  readonly dur: number;
  readonly selected: boolean;
  readonly props: readonly PropEntry[];
  readonly rootRef: RefObject<HTMLDivElement | null>;
  readonly onSelectFrame: (frameId: string) => void;
  readonly onMoveFrame: (frameId: string, t: number) => void;
}

function FrameKey({ frame, index, dur, selected, props, rootRef, onSelectFrame, onMoveFrame }: KeyProps) {
  const draggingRef = useRef(false);
  return (
    <button
      type="button"
      className={`clip-tl-key code-mt-key${selected ? ' on' : ''}`}
      data-drag="key"
      data-testid={`code-mt-key-${index}`}
      data-frame-id={frame.id}
      data-key-t={frame.t}
      data-key-selected={selected ? '1' : '0'}
      style={{ left: `${pct(frame.t, dur)}%` }}
      title={frameTitle(frame, props)}
      aria-label={`关键帧 ${timeText(frame.t)} 秒`}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        draggingRef.current = true;
        onSelectFrame(frame.id);
      }}
      onPointerMove={(event) => {
        if (!draggingRef.current) return;
        const root = rootRef.current;
        if (root !== null) onMoveFrame(frame.id, barTime(event.clientX, root.getBoundingClientRect(), dur));
      }}
      onPointerUp={() => { draggingRef.current = false; }}
      onPointerCancel={() => { draggingRef.current = false; }}
    />
  );
}

interface BlockProps {
  readonly name: string;
  readonly dur: number;
  readonly frames: readonly FrameDraft[];
  readonly selectedFrameId: string | null;
  readonly props: readonly PropEntry[];
  readonly rootRef: RefObject<HTMLDivElement | null>;
  readonly onSelectFrame: (frameId: string) => void;
  readonly onMoveFrame: (frameId: string, t: number) => void;
}

function MiniBlock({ name, dur, frames, selectedFrameId, props, rootRef, onSelectFrame, onMoveFrame }: BlockProps) {
  const first = frames[0];
  const last = frames[frames.length - 1];
  return (
    <div className="code-mt-body">
      <div
        className="clip-tl-block existence-block code-mt-block"
        data-testid="code-mt-block"
        data-actions="1"
        style={{ left: 0, width: '100%', height: 38 }}
      >
        <span className="clip-tl-name">{name || '未命名包装'}</span>
        <div className="clip-tl-key-row code-mt-key-row" style={{ top: 14, height: 10 }}>
          {frames.map((frame, index) => (
            <FrameKey
              key={frame.id}
              frame={frame}
              index={index}
              dur={dur}
              selected={frame.id === selectedFrameId}
              props={props}
              rootRef={rootRef}
              onSelectFrame={onSelectFrame}
              onMoveFrame={onMoveFrame}
            />
          ))}
        </div>
        <div className="clip-tl-prop-lane code-mt-lane" data-kind="props" style={{ top: 24, height: 12 }}>
          <svg className="clip-tl-prop-keys" style={{ height: 12 }} aria-hidden="true">
            {first !== undefined && last !== undefined && frames.length > 1 ? (
              <line
                className="clip-tl-prop-key-line"
                x1={`${pct(first.t, dur)}%`}
                y1={6}
                x2={`${pct(last.t, dur)}%`}
                y2={6}
              />
            ) : null}
            {frames.map((frame) => (
              <circle key={frame.id} className="clip-tl-prop-key-dot" cx={`${pct(frame.t, dur)}%`} cy={6} r={2.5} />
            ))}
          </svg>
        </div>
      </div>
    </div>
  );
}

export function PaintCodeMiniTimeline({
  name, dur, fps, playhead, selectedFrameId, frames, props, onSeek, onSelectFrame, onMoveFrame,
}: Props) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const seekingRef = useRef(false);
  const ticks = ticksOf(dur, tickStepForDuration(dur));
  const seekAt = (event: ReactPointerEvent<HTMLElement>): void => {
    const root = rootRef.current;
    if (root !== null) onSeek(barTime(event.clientX, root.getBoundingClientRect(), dur));
  };
  const startSeek = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    seekingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    seekAt(event);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Home') { event.preventDefault(); onSeek(0); return; }
    if (event.key === 'End') { event.preventDefault(); onSeek(dur); return; }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = 1 / Math.max(1, fps);
    const next = Math.min(dur, Math.max(0, playhead + (event.key === 'ArrowRight' ? step : -step)));
    onSeek(Math.round(next * 1000) / 1000);
  };
  return (
    <div className="code-mt" data-testid="code-mt">
      <div className="code-mt-head">
        <span>时间轴</span>
        <b data-testid="code-mt-now">{timeText(playhead)} / {timeText(dur)}s</b>
      </div>
      <div
        ref={rootRef}
        className="code-mt-track"
        data-testid="code-mt-track"
        tabIndex={0}
        aria-label="包装时间轴（方向键逐帧定位）"
        onPointerDown={startSeek}
        onPointerMove={(event) => { if (seekingRef.current) seekAt(event); }}
        onPointerUp={() => { seekingRef.current = false; }}
        onPointerCancel={() => { seekingRef.current = false; }}
        onKeyDown={onKeyDown}
      >
        <div className="clip-tl-ruler code-mt-ruler" data-testid="code-mt-ruler">
          {ticks.map((t, index) => (
            <span
              key={t}
              className={`clip-tl-tick code-mt-tick${index === ticks.length - 1 ? ' is-end' : ''}`}
              style={{ left: `${pct(t, dur)}%` }}
            >
              {timeText(t)}s
            </span>
          ))}
        </div>
        <MiniBlock
          name={name}
          dur={dur}
          frames={frames}
          selectedFrameId={selectedFrameId}
          props={props}
          rootRef={rootRef}
          onSelectFrame={onSelectFrame}
          onMoveFrame={onMoveFrame}
        />
        <div
          className="clip-tl-playhead code-mt-playhead"
          data-testid="code-mt-playhead"
          style={{ left: `${pct(playhead, dur)}%` }}
        >
          <span className="clip-tl-knob" />
          <span className="clip-tl-playhead-hit" data-testid="code-mt-playhead-hit" />
        </div>
      </div>
      <p className="note code-mt-tip">点刻度 / 拖时针定位（方向键逐帧），拖菱形改时间；选中帧后在下方改全部属性值 / 删帧。</p>
    </div>
  );
}
// 包装编辑器内的单段迷你时间轴：一个 block = 这段动作事件内的帧（不接底部多实例时间轴）。
// 每行一个属性轨道；菱形就是关键帧，点空白定位、点菱形选中、拖动菱形改时间。
import { useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { TrackDraft } from './paint-code-action-model.ts';

export interface MiniTrackView {
  readonly prop: string;
  readonly label: string;
  readonly tip: string;
  readonly draft: TrackDraft;
}

interface Props {
  readonly dur: number;
  readonly playhead: number;
  readonly selectedProp: string | null;
  readonly selectedKeyId: string | null;
  readonly tracks: readonly MiniTrackView[];
  readonly onSelectProp: (prop: string) => void;
  readonly onToggle: (prop: string, on: boolean) => void;
  readonly onSelectKey: (prop: string, keyId: string) => void;
  readonly onSeek: (t: number) => void;
  readonly onMoveKey: (prop: string, keyId: string, t: number) => void;
}

const pct = (t: number, dur: number): number => Math.min(100, Math.max(0, (t / Math.max(0.001, dur)) * 100));
const timeText = (t: number): string => (Math.abs(t - Math.round(t)) < 1e-6 ? String(Math.round(t)) : String(Math.round(t * 100) / 100));

function barTime(clientX: number, rect: DOMRect, dur: number): number {
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
  return Math.round(ratio * dur * 1000) / 1000;
}

interface RowProps {
  readonly track: MiniTrackView;
  readonly dur: number;
  readonly playhead: number;
  readonly selected: boolean;
  readonly selectedKeyId: string | null;
  readonly onSelectProp: (prop: string) => void;
  readonly onToggle: (prop: string, on: boolean) => void;
  readonly onSelectKey: (prop: string, keyId: string) => void;
  readonly onSeek: (t: number) => void;
  readonly onMoveKey: (prop: string, keyId: string, t: number) => void;
}

function MiniTrackRow({
  track, dur, playhead, selected, selectedKeyId,
  onSelectProp, onToggle, onSelectKey, onSeek, onMoveKey,
}: RowProps) {
  const dragRef = useRef<{ keyId: string; rect: DOMRect } | null>(null);
  const { prop, label, tip, draft } = track;
  const sorted = [...draft.keys].sort((a, b) => a.t - b.t);
  const selectedTime = sorted.find((key) => key.id === selectedKeyId)?.t;
  return (
    <div className={`code-mt-row${selected ? ' is-sel' : ''}${draft.on ? '' : ' is-off'}`} data-testid={`code-mt-row-${prop}`}>
      <label className="code-mt-name" title={tip} onClick={(event) => event.stopPropagation()}>
        <input
          type="checkbox"
          data-testid={`code-track-on-${prop}`}
          checked={draft.on}
          onChange={(event) => onToggle(prop, event.target.checked)}
        />
        <span>{label}</span>
      </label>
      <div
        className="code-mt-bar"
        data-testid={`code-mt-bar-${prop}`}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          onSelectProp(prop);
          onSeek(barTime(event.clientX, event.currentTarget.getBoundingClientRect(), dur));
        }}
      >
        <div className="code-mt-line" />
        <i className="code-mt-playhead" style={{ left: `${pct(playhead, dur)}%` }} />
        {draft.on ? sorted.map((key, index) => (
          <button
            key={key.id}
            type="button"
            className={`code-mt-key${selectedKeyId === key.id && selected ? ' is-sel' : ''}`}
            data-testid={`code-mt-key-${prop}-${index}`}
            title={`${timeText(key.t)}s · ${key.v}（拖动改时间）`}
            aria-label={`${label} 关键帧 ${timeText(key.t)} 秒`}
            style={{ left: `${pct(key.t, dur)}%` }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              const bar = event.currentTarget.parentElement;
              if (bar === null) return;
              dragRef.current = { keyId: key.id, rect: bar.getBoundingClientRect() };
              onSelectProp(prop);
              onSelectKey(prop, key.id);
            }}
            onPointerMove={(event) => {
              const drag = dragRef.current;
              if (drag?.keyId === key.id) onMoveKey(prop, key.id, barTime(event.clientX, drag.rect, dur));
            }}
            onPointerUp={() => { dragRef.current = null; }}
            onPointerCancel={() => { dragRef.current = null; }}
          />
        )) : null}
      </div>
      <span className="code-mt-val">{draft.on && selectedTime !== undefined ? `${timeText(selectedTime)}s` : draft.on ? '' : '关'}</span>
    </div>
  );
}

export function PaintCodeMiniTimeline({
  dur, playhead, selectedProp, selectedKeyId, tracks,
  onSelectProp, onToggle, onSelectKey, onSeek, onMoveKey,
}: Props) {
  return (
    <div className="code-mt" data-testid="code-mt">
      <div className="code-mt-head">
        <span>时间轴 · 单段 block</span>
        <b data-testid="code-mt-now">{timeText(playhead)} / {timeText(dur)}s</b>
      </div>
      <div className="code-mt-block" data-testid="code-mt-block">
        <div className="code-mt-ruler" aria-hidden="true">
          <span />
          <div className="code-mt-ruler-bar">
            <i style={{ left: '0%' }}>0s</i>
            <i style={{ left: '50%' }}>{timeText(dur / 2)}s</i>
            <i style={{ left: '100%' }}>{timeText(dur)}s</i>
          </div>
          <span />
        </div>
        {tracks.length === 0 ? <p className="note">没有可写的连续属性。</p> : null}
        {tracks.map((track) => (
          <MiniTrackRow
            key={track.prop}
            track={track}
            dur={dur}
            playhead={playhead}
            selected={selectedProp === track.prop && track.draft.on}
            selectedKeyId={selectedKeyId}
            onSelectProp={onSelectProp}
            onToggle={onToggle}
            onSelectKey={onSelectKey}
            onSeek={onSeek}
            onMoveKey={onMoveKey}
          />
        ))}
      </div>
      <p className="note code-mt-tip">点轨道定位预览，拖动菱形改时间；选中帧后在下方改值 / 删帧。</p>
    </div>
  );
}
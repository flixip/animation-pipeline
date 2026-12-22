// 主轴时间轨的片段行：线性片段块（进度光条 / 名称 / 时长 / 转场钮）+ 右缘时长拖拽手柄。
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { ClipSpan } from '../../clip/clip-spans.ts';
import type { ClipMeta } from '../../clip/clip-meta.ts';
import { MIN_DUR } from '../../clip/clip-ops.ts';
import { TRANSITION_LABEL } from '../../clip/clip-transition.ts';

export interface GlobalClipRowProps {
  readonly segments: readonly ClipSpan[];
  readonly pps: number;
  readonly currentFile: string | null;
  readonly filmT: number;
  readonly resizingFile: string | null;
  readonly meta: Readonly<Record<string, ClipMeta>>;
  readonly onPick: (file: string) => void;
  readonly onEnter: (file: string) => void;
  readonly onTrimDown: (event: ReactPointerEvent<HTMLElement>, file: string, duration: number, minDur: number) => void;
}

export function GlobalClipRow({
  segments,
  pps,
  currentFile,
  filmT,
  resizingFile,
  meta,
  onPick,
  onEnter,
  onTrimDown,
}: GlobalClipRowProps) {
  return (
    <>
      {segments.map((segment, index) => {
        const left = segment.start * pps;
        const width = Math.max(segment.duration * pps, 2);
        const active = segment.file === currentFile;
        const info = meta[segment.file];
        const minDur = info?.minDur ?? MIN_DUR;
        const contentEnd = info?.contentEnd ?? 0;
        const progress =
          filmT <= segment.start
            ? 0
            : filmT >= segment.start + segment.duration
              ? 1
              : segment.duration > 0
                ? (filmT - segment.start) / segment.duration
                : 0;
        const showName = width >= 30;
        const showDur = width >= 72;
        const prevId = index > 0 ? (segments[index - 1]?.clipId ?? '上一段') : '上一段';
        return (
          <div
            key={segment.file}
            className="clip-gtl-clip"
            data-testid="clip-gtl-clip"
            data-clip={segment.file}
            data-active={active ? '1' : undefined}
            data-resizing={resizingFile === segment.file ? '1' : undefined}
            style={{ left, width }}
            title={`${segment.clipId} · ${segment.start.toFixed(2)}–${(segment.start + segment.duration).toFixed(2)}s（时长 ${segment.duration.toFixed(2)}s · 有效 ${contentEnd.toFixed(2)}s）· 单击选中 / 双击进入 / 拖右缘调时长`}
            onClick={() => onPick(segment.file)}
            onDoubleClick={() => onEnter(segment.file)}
          >
            {progress > 0 ? (
              <span className="clip-gtl-clip-fill" style={{ width: `${Math.round(progress * 1000) / 10}%` }} />
            ) : null}
            {showName ? <span className="clip-gtl-clip-name">{segment.clipId}</span> : null}
            {showDur ? <span className="clip-gtl-clip-dur">{segment.duration.toFixed(2)}s</span> : null}
            <span
              className="clip-gtl-clip-trim"
              data-testid="clip-gtl-clip-trim"
              data-clip={segment.file}
              title={`拖右缘调整片段时长（最短 ${minDur.toFixed(2)}s）`}
              onPointerDown={(event) => onTrimDown(event, segment.file, segment.duration, minDur)}
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
            />
            {segment.transition === undefined ? null : (
              <button
                type="button"
                className="clip-gtl-trans"
                data-testid="clip-gtl-transition"
                data-kind={segment.transition.kind}
                title={`${prevId} → ${segment.clipId}：${TRANSITION_LABEL[segment.transition.kind]} ${segment.transition.dur}s（点它看属性）`}
                onClick={(event) => {
                  event.stopPropagation();
                  onPick(segment.file);
                }}
                onDoubleClick={(event) => event.stopPropagation()}
              >
                ⋈
              </button>
            )}
          </div>
        );
      })}
    </>
  );
}
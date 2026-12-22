// 时间轴上的「存在块」视觉（对齐旧 clip-shell.css `.behavior-block` + 旧 `.clip-block.on` 的像素规格）：
//
//   - 存在块：高 22px、1px 边框 + 圆角 5、青蓝渐变 `#3f8ea3 → #2d7087`、字 11px/20px 500、`#e7f4fa`；
//     选中 = 白底 `#eef2f6` 上内叠蓝块（`::before inset: 0 4px`，上下露 1px 白、左右露 5px 白）；
//   - 有动作条时向下长高（标题带 14px + 动作条 12px/条 + 2px 间隔），基础与骨姿态各占一条并行线；
//   - 同轨有更高的块时，本块由 `fillHeight` 撑满整行高度，块内标题/动作线随多余高度平分上下留白，避免空一段；
//   - 渐入 -->| / 渐出 |--> / 动作段 o---o / 关键帧 ♦ 均保留嵌入块内。
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { ClipInstance } from '../../contract/schema/clip-core.ts';
import type { CoreActionBlock } from '../../contract/schema/clip-action-block.ts';
import { instanceLabelOf } from '../../contract/schema/instance-kind.ts';
import { coreActionSegments } from '../../contract/core-motion.ts';
import { globalKeyMarks } from '../../contract/key-marks.ts';
import { ClipKeyMarks, KEY_ROW_H } from './ClipKeyMarks.tsx';
import { baseMotionLane, boneMotionLane } from '../../contract/motion-lanes.ts';
import type { MotionLaneData } from '../../contract/motion-lanes.ts';
import { layoutPropActionLanes } from '../../contract/prop-lanes.ts';
import type { PropActionLane as PropLaneData } from '../../contract/prop-lanes.ts';
import { blockOf } from './clip-scale.ts';

/** 存在块基础高度：旧 BehaviorTrack 的 BLOCK_H = 22。 */
export const BLOCK_H = 22;
/** 一行存在轨的内容高（块刚好占满轨道，不再加额外间距）。 */
export const ROW_H = 22;
/** 轨道之间的 1px 分割线高度（不额外制造空隙，只留分隔线）。 */
export const ROW_DIVIDER = 1;
/** 行区顶部内边距。 */
export const ROWS_PAD = 4;
/** 单条动作线高 / 并行子行步距。 */
export const ACTION_H = 12;
export const ACTION_ROW_H = 14;
/** 带动作条时顶部名字带的高度（给 11px 字留出完整一行）。 */
export const TITLE_H = 14;

export type ActionLaneKind = 'base' | 'bones' | 'props';

const BASE_COLOR = '#6aa9ff';
const BONE_COLOR = '#d7a1ff';

/** 这个实例需要几条并行动作带（基础蓝 / 骨姿态紫 / 属性动作金，同时动作可占多条动作带），顺序固定。 */
export function actionLanesOf(instance: ClipInstance): ActionLaneKind[] {
  const segments = coreActionSegments(instance);
  const lanes: ActionLaneKind[] = [];
  if (segments.some((segment) => segment.base)) lanes.push('base');
  if (segments.some((segment) => segment.bones)) lanes.push('bones');
  const propLaneCount = layoutPropActionLanes(instance).length;
  for (let i = 0; i < propLaneCount; i += 1) lanes.push('props');
  return lanes;
}

/** 块的内容高度：无动作条时 22（对齐旧 behavior-block）；有动作条时标题带 + 全局关键帧行 + 动作条 + 2px 底距。 */
export function rowHeightOf(instance: ClipInstance): number {
  const lanes = actionLanesOf(instance).length;
  if (lanes === 0) return BLOCK_H;
  const stackHeight = lanes * ACTION_H + (lanes - 1) * 2;
  return TITLE_H + KEY_ROW_H + stackHeight + 2;
}

function EnterFade({ width, height }: { readonly width: number; readonly height: number }) {
  const w = Math.max(width, 1);
  const y = height / 2;
  const tip = Math.max(1, w - 1);
  return (
    <svg className="clip-tl-fade-in" width={w} height={height} aria-hidden="true">
      <rect x={0} y={0} width={w} height={height} fill="rgba(96,176,224,0.10)" />
      <line x1={1} y1={y} x2={tip} y2={y} stroke="#8fd3f4" strokeWidth={1.2} />
      {w >= 6 ? <polygon points={`${tip},${y} ${Math.max(1, tip - 4)},${y - 2.6} ${Math.max(1, tip - 4)},${y + 2.6}`} fill="#8fd3f4" /> : null}
      <line x1={Math.max(0.5, w - 0.5)} y1={Math.max(1, y - 5)} x2={Math.max(0.5, w - 0.5)} y2={Math.min(height - 1, y + 5)} stroke="#8fd3f4" strokeWidth={1.2} />
    </svg>
  );
}

function ExitFade({ width, height }: { readonly width: number; readonly height: number }) {
  const w = Math.max(width, 1);
  const y = height / 2;
  const tip = Math.max(1, w - 1);
  return (
    <svg className="clip-tl-fade-out" width={w} height={height} aria-hidden="true">
      <rect x={0} y={0} width={w} height={height} fill="rgba(240,170,100,0.10)" />
      <line x1={0.5} y1={Math.max(1, y - 5)} x2={0.5} y2={Math.min(height - 1, y + 5)} stroke="#f0b27a" strokeWidth={1.2} />
      <line x1={1} y1={y} x2={tip} y2={y} stroke="#f0b27a" strokeWidth={1.2} />
      {w >= 6 ? <polygon points={`${tip},${y} ${Math.max(1, tip - 4)},${y - 2.6} ${Math.max(1, tip - 4)},${y + 2.6}`} fill="#f0b27a" /> : null}
    </svg>
  );
}

function MotionLane({
  kind, lane, selectedKey, pps, top,
}: {
  readonly kind: 'base' | 'bones';
  readonly lane: MotionLaneData;
  readonly selectedKey: number | null;
  readonly pps: number;
  readonly top: number;
}) {
  const color = kind === 'base' ? BASE_COLOR : BONE_COLOR;
  return (
    <div className="clip-tl-action-lane" data-kind={kind} style={{ top, height: ACTION_H }}>
      {lane.segments.map((segment, index) => {
        const x1 = segment.from * pps;
        const w = Math.max(0, (segment.to - segment.from) * pps);
        const segSelected = selectedKey !== null && (near(segment.from, selectedKey) || near(segment.to, selectedKey));
        const prev = lane.segments[index - 1];
        const startsRun = prev === undefined || !near(prev.to, segment.from);
        return (
          <div
            key={`${kind}-${segment.from}`}
            className="clip-tl-action"
            data-selected={segSelected ? '1' : '0'}
            title={`${kind === 'base' ? '基础变换' : '骨姿态'} · ${Number(segment.from.toFixed(2))}s → ${Number(segment.to.toFixed(2))}s${segment.hold ? ' · 保持' : ''}`}
            style={{ left: x1, width: w, height: ACTION_H, color }}
          >
            <svg width={w} height={ACTION_H} aria-hidden="true">
              <line
                x1={0}
                y1={6}
                x2={w}
                y2={6}
                stroke={color}
                strokeWidth={segSelected ? 2.4 : 1.8}
                strokeDasharray={segment.hold ? '3 3' : undefined}
              />
            </svg>
            {w >= 28 && startsRun ? (
              <span className="clip-tl-action-label" style={{ maxWidth: Math.max(0, w - 8) }}>
                {kind === 'base' ? '基础' : '姿态'}
              </span>
            ) : null}
          </div>
        );
      })}
      <svg className="clip-tl-lane-dots" height={ACTION_H} aria-hidden="true">
        {Array.from(new Set(lane.segments.flatMap((segment) => [segment.from, segment.to]))).map((t) => (
          <circle key={`${kind}-dot-${t}`} cx={t * pps} cy={6} r={2.5} fill={color} data-lane-dot={kind} data-dot-t={t} />
        ))}
      </svg>
    </div>
  );
}
function PropKeyMarks({ segments, dots, pps }: {
  readonly segments: PropLaneData['segments'];
  readonly dots: readonly number[];
  readonly pps: number;
}) {
  return (
    <svg className="clip-tl-prop-keys" style={{ height: ACTION_H }} aria-hidden="true">
      {segments.map(([from, to], index) => (
        <line
          key={`seg-${index}`}
          x1={from * pps}
          y1={6}
          x2={to * pps}
          y2={6}
          className="clip-tl-prop-key-line"
        />
      ))}
      {dots.map((t) => (
        <circle key={`dot-${t}`} className="clip-tl-prop-key-dot" cx={t * pps} cy={6} r={2.5} />
      ))}
    </svg>
  );
}
const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6;

function PropActionGroup({
  block, laneIndex, pps, locks,
}: {
  readonly block: CoreActionBlock;
  readonly laneIndex: number;
  readonly pps: number;
  readonly locks: NonNullable<ClipInstance['frameLocks']>;
}) {
  const w = Math.max(1, block.dur * pps);
  const end = block.at + block.dur;
  const locked = locks.some(
    (lock) => (near(lock.a, block.at) && near(lock.b, end)) || (near(lock.a, end) && near(lock.b, block.at)),
  );
  return (
    <div
      className="clip-tl-prop-action"
      data-testid="clip-action-block"
      data-action-block-id={block.id}
      data-action-id={block.actionId}
      data-action-at={block.at}
      data-action-dur={block.dur}
      data-action-lane={laneIndex}
      data-lock-dur={locked ? '1' : '0'}
      style={{ left: block.at * pps, width: w }}
      title={`动作「${block.label}」· ${Number(block.at.toFixed(2))}s → ${Number(end.toFixed(2))}s（${Number(block.dur.toFixed(2))}s） · 写入 ${block.writes.join(', ')}`}
    >
      {w >= 44 ? (
        <span className="clip-tl-prop-action-label" style={{ left: 10, maxWidth: Math.max(0, w - 18) }}>
          {block.label}
        </span>
      ) : null}
    </div>
  );
}

function PropActionLane({
  lane, laneIndex, pps, top, locks,
}: {
  readonly lane: PropLaneData;
  readonly laneIndex: number;
  readonly pps: number;
  readonly top: number;
  readonly locks: NonNullable<ClipInstance['frameLocks']>;
}) {
  const { blocks, segments } = lane;
  // 菱形统一在全局帧行（每个时刻只有一颗）；属性金线只在小圆点标出自己活动段的端点。
  const dotTimes = Array.from(new Set(segments.flatMap(([from, to]) => [from, to]))).sort((a, b) => a - b);

  return (
    <div className="clip-tl-prop-lane" data-kind="props" data-action-lane={laneIndex} style={{ top, height: ACTION_H }}>
      <PropKeyMarks segments={segments} dots={dotTimes} pps={pps} />
      {blocks.map((block) => (
        <PropActionGroup key={block.id} block={block} laneIndex={laneIndex} pps={pps} locks={locks} />
      ))}
    </div>
  );
}

export interface ClipBlockProps {
  readonly instance: ClipInstance;
  readonly pps: number;
  readonly selected: boolean;
  readonly selectedKey: number | null;
  readonly selectedKeys?: readonly number[];
  readonly dragging: boolean;
  /** 脱轨时块相对原行的纵向跟手位移（px）；0 = 没脱轨。 */
  readonly offsetY: number;
  readonly detached: boolean;
  readonly dropping: boolean;
  /** 所在轨道的行内容高（同轨最高块的高度）；本块比它矮时撑满到该高度。 */
  readonly fillHeight: number;
  readonly onDown: (event: ReactPointerEvent<HTMLDivElement>, instance: ClipInstance) => void;
}

export function ClipBlock({
  instance, pps, selected, selectedKey, selectedKeys = [], dragging, offsetY, detached, dropping, fillHeight, onDown,
}: ClipBlockProps) {
  const geo = blockOf(instance, pps);
  const lanes = actionLanesOf(instance);
  const baseLane = baseMotionLane(instance);
  const boneLane = boneMotionLane(instance);
  const propLanes = layoutPropActionLanes(instance);
  const keyMarks = globalKeyMarks(instance);
  let propCursor = 0;
  const intrinsicHeight = rowHeightOf(instance);
  const height = Math.max(intrinsicHeight, fillHeight);
  /** 被同轨更高块撑高时，多出来的高度平分到内容上下，保持视觉居中。 */
  const extraTop = (height - intrinsicHeight) / 2; const kindLabel = instanceLabelOf(instance);
  const stackTop = lanes.length === 0 ? 0 : TITLE_H + KEY_ROW_H;
  const keyRowTop = extraTop + (lanes.length === 0 ? (intrinsicHeight - KEY_ROW_H) / 2 : TITLE_H);
  const activeSelectedKey = selected ? selectedKey : null;
  const activeSelectedKeys = selected ? selectedKeys : [];

  return (
    <div
      className="clip-tl-block existence-block"
      data-testid="existence-block"
      data-selected={selected ? '1' : '0'}
      data-actions={lanes.length === 0 ? '0' : '1'}
      data-filled={height > intrinsicHeight ? '1' : '0'}
      data-dragging={dragging ? '1' : '0'}
      data-detached={detached ? '1' : '0'}
      data-dropping={dropping ? '1' : '0'}
      data-id={instance.id}
      style={{
        left: geo.left,
        width: geo.width,
        height,
        transform: offsetY === 0 ? undefined : `translateY(${offsetY}px)`,
      }}
      title={
        `${instance.id}${kindLabel === '' ? '' : ` · ${kindLabel}`}：存在 ${Number(instance.existence.at.toFixed(2))}s → ` +
        `${Number((instance.existence.at + instance.existence.dur).toFixed(2))}s（${Number(instance.existence.dur.toFixed(2))}s）` +
        `${instance.existence.enter ? ` · 渐入 ${instance.existence.enter.dur}s` : ''}${instance.existence.exit ? ` · 渐出 ${instance.existence.exit.dur}s` : ''}`
      }
      onPointerDown={(event) => onDown(event, instance)}
    >
      <span className="clip-tl-name" style={{ top: extraTop }}>
        {instance.id}
        {kindLabel === '' ? '' : ` · ${kindLabel}`}
      </span>
      {geo.enterW > 0 ? (
        <span className="clip-tl-fade-wrap" title={`渐入 ${instance.existence.enter?.dur}s`}>
          <EnterFade width={geo.enterW} height={height} />
        </span>
      ) : null}
      {geo.exitW > 0 ? (
        <span className="clip-tl-fade-wrap clip-tl-fade-wrap-out" title={`渐出 ${instance.existence.exit?.dur}s`}>
          <ExitFade width={geo.exitW} height={height} />
        </span>
      ) : null}
      {lanes.map((kind, laneIndex) => {
        const top = stackTop + extraTop + laneIndex * ACTION_ROW_H;
        if (kind === 'props') {
          const lane = propLanes[propCursor] ?? { blocks: [], props: [], times: [], segments: [] };
          const index = propCursor;
          propCursor += 1;
          return (
            <PropActionLane
              key={`props-${index}`}
              lane={lane}
              laneIndex={index}
              pps={pps}
              top={top}
              locks={instance.frameLocks ?? []}
            />
          );
        }
        return (
          <MotionLane
            key={kind}
            kind={kind}
            lane={kind === 'base' ? baseLane : boneLane}
            selectedKey={activeSelectedKey}
            pps={pps}
            top={top}
          />
        );
      })}
      <ClipKeyMarks
        marks={keyMarks} pps={pps} top={keyRowTop}
        selectedKey={activeSelectedKey} selectedKeys={activeSelectedKeys} locks={instance.frameLocks ?? []}
      />
      <span className="clip-tl-edge left" data-drag="left" title="出生时刻" />
      <span className="clip-tl-edge right" data-drag="right" title="存在时长" />
    </div>
  );
}
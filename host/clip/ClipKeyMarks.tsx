// 时间轴存在块上的「全局关键帧行」：一帧 = 某一时刻实例的全部状态快照。
// 动作起止帧、手动属性帧、基础/骨姿态帧都是同一种普通帧：同一时刻只有一颗同样的菱形，
// 都可选中 / 拖动 / 删除；每条线自己的段用圆点标出（在各 lane 里画）。
// 锁帧：两颗帧用一条金色虚线连起来并带锁形图标；Ctrl 点选两帧后可锁 / 解锁。
import type { ClipInstance } from '../../contract/schema/clip-core.ts';
import type { GlobalKeyMark } from '../../contract/key-marks.ts';

const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6;

/** 全局关键帧行高：菱形独立一行，不压在基础/姿态/属性线上，让各线的圆点能露出来。 */
export const KEY_ROW_H = 10;

export function ClipKeyMarks({
  marks, pps, top, selectedKey, selectedKeys = [], locks = [],
}: {
  readonly marks: readonly GlobalKeyMark[];
  readonly pps: number;
  readonly top: number;
  readonly selectedKey: number | null;
  readonly selectedKeys?: readonly number[];
  readonly locks?: NonNullable<ClipInstance['frameLocks']>;
}) {
  const isSelected = (t: number): boolean =>
    selectedKeys.length > 0
      ? selectedKeys.some((key) => near(key, t))
      : selectedKey !== null && near(t, selectedKey);
  const isLocked = (t: number): boolean => locks.some((lock) => near(lock.a, t) || near(lock.b, t));
  return (
    <div className="clip-tl-key-row" style={{ top, height: KEY_ROW_H }}>
      {locks.map((lock) => {
        const width = Math.max(0, (lock.b - lock.a) * pps);
        if (width <= 0) return null;
        return (
          <span
            key={`lock-${lock.a}-${lock.b}`}
            className="clip-tl-frame-lock"
            data-testid="clip-frame-lock"
            data-lock-a={lock.a}
            data-lock-b={lock.b}
            style={{ left: lock.a * pps, width }}
            title={`锁帧 ${lock.a}–${lock.b}s：两帧间隔固定，拖动任一端整组平移`}
          >
            {width >= 22 ? (
              <i className="clip-tl-frame-lock-tag" aria-hidden="true">
                <svg width="8" height="8" viewBox="0 0 10 10" fill="none" focusable="false">
                  <path d="M3 4.2V3a2 2 0 0 1 4 0v1.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                  <rect x="1.8" y="4.2" width="6.4" height="4.6" rx="1.2" fill="currentColor" />
                </svg>
              </i>
            ) : null}
          </span>
        );
      })}
      {marks.map((mark) => {
        const keyOn = isSelected(mark.t);
        const keyLocked = isLocked(mark.t);
        return (
          <span
            className={`clip-tl-key${keyOn ? ' on' : ''}${keyLocked ? ' locked' : ''}`}
            key={`key-${mark.t}`}
            data-drag="key"
            data-key-t={mark.t}
            data-key-lane="global"
            data-key-selected={keyOn ? '1' : '0'}
            data-key-locked={keyLocked ? '1' : '0'}
            style={{ left: mark.t * pps }}
            title={`关键帧 ${Number(mark.t.toFixed(2))}s · 记录这一时刻所有状态（每条线用圆点标出对应段）${keyLocked ? ' · 已锁帧（与配对帧间隔固定）' : ''}`}
          />
        );
      })}
    </div>
  );
}
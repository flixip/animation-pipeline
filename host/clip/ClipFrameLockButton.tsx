// 时间轴工具栏的「锁帧 / 解锁帧」按钮：Ctrl 点选两颗全局帧后把两帧绑成间隔固定。
import type { ClipCore, ClipInstance } from '../../contract/schema/clip-core.ts';
import { CoreEditError } from '../app/core-errors.ts';
import { isFramePairLocked, toggleFrameLock } from '../app/core-frame-locks.ts';
import type { ClipToastKind } from './ClipToast.tsx';

export function ClipFrameLockButton({
  clip,
  instance,
  selectedKeys,
  onCommit,
  onNotify,
}: {
  readonly clip: ClipCore;
  readonly instance: ClipInstance | null;
  readonly selectedKeys: readonly number[];
  readonly onCommit: (next: ClipCore, note: string) => void;
  readonly onNotify?: (message: string, kind?: ClipToastKind) => void;
}) {
  const pair = [...selectedKeys].sort((x, y) => x - y);
  const a = pair.length === 2 ? pair[0] : undefined;
  const b = pair.length === 2 ? pair[1] : undefined;
  const validPair = a !== undefined && b !== undefined && Math.abs(a - b) > 1e-6;
  const canLock = instance !== null && validPair;
  const locked = canLock && a !== undefined && b !== undefined && isFramePairLocked(instance, a, b);
  const click = (): void => {
    if (instance === null || a === undefined || b === undefined || !validPair) return;
    try {
      const nextInstance = toggleFrameLock(instance, a, b);
      const next: ClipCore = {
        ...clip,
        instances: clip.instances.map((item) => (item.id === instance.id ? nextInstance : item)),
      };
      const note = locked ? `解锁帧 ${a}–${b}s` : `锁帧 ${a}–${b}s（间隔固定）`;
      onCommit(next, note);
      onNotify?.(locked ? `已解锁帧 ${a}–${b}s` : `已锁帧 ${a}–${b}s：两帧间隔固定`, 'info');
    } catch (error) {
      if (!(error instanceof CoreEditError)) throw error;
      onNotify?.(error.message, 'warn');
    }
  };
  const title = canLock
    ? locked
      ? `解除 ${a}–${b}s 这两帧的锁帧`
      : `锁定 ${a}–${b}s 这两帧：之后拖动任一端，两帧间隔固定（整组平移）`
    : '按住 Ctrl 在时间轴上点选两颗帧（恰好两帧）后可锁帧';
  return (
    <button
      type="button"
      className={`clip-tl-lock${locked ? ' on' : ''}`}
      data-testid="clip-lock-frames"
      data-locked={locked ? '1' : '0'}
      disabled={!canLock}
      title={title}
      onClick={click}
    >
      {locked ? '解锁帧' : '锁帧'}
    </button>
  );
}
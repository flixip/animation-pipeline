// 剪辑区右下角操作提示：锁帧 / 自动缩帧 / 拖帧越界等反馈浮在视口右下，不再塞进时间轴小格子。
import { useCallback, useEffect, useRef, useState } from 'react';

export type ClipToastKind = 'info' | 'warn';

export interface ClipToastMessage {
  readonly id: number;
  readonly text: string;
  readonly kind: ClipToastKind;
}

export interface ClipToastState {
  readonly message: ClipToastMessage | null;
  readonly show: (text: string, kind?: ClipToastKind) => void;
  readonly dismiss: () => void;
}

export function useClipToast(ms = 3600): ClipToastState {
  const [message, setMessage] = useState<ClipToastMessage | null>(null);
  const idRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const clearTimer = useCallback((): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  const dismiss = useCallback((): void => {
    clearTimer();
    setMessage(null);
  }, [clearTimer]);
  const show = useCallback((text: string, kind: ClipToastKind = 'warn'): void => {
    clearTimer();
    idRef.current += 1;
    setMessage({ id: idRef.current, text, kind });
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setMessage(null);
    }, ms);
  }, [clearTimer, ms]);
  useEffect(() => clearTimer, [clearTimer]);
  return { message, show, dismiss };
}

export function ClipToast({ toast }: { readonly toast: ClipToastState }) {
  if (toast.message === null) return null;
  return (
    <div className={`clip-toast ${toast.message.kind}`} role="alert" data-testid="clip-toast" title={toast.message.text}>
      <span className="clip-toast-text">{toast.message.text}</span>
      <button type="button" className="clip-toast-close" aria-label="关闭提示" onClick={toast.dismiss}>×</button>
    </div>
  );
}
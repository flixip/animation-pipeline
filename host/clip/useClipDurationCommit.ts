// 主轴拖片段时长后的写盘入口：当前会话就是这一段就直接 commit；刚切换片段还没读完就先排队，等会话读完再写。
// 写盘走 session.commit，因此撤销栈（recordClipWrite）与 409/失败回滚沿用片段会话的原有机制。
import { useCallback, useEffect, useRef } from 'react';
import { patchClipDuration } from '../app/core-edit.ts';
import type { ClipSession } from './useClip.ts';

interface PendingDuration {
  readonly file: string;
  readonly duration: number;
  readonly note: string;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
}

export function useClipDurationCommit(session: ClipSession): (file: string, duration: number, note: string) => Promise<void> {
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const pendingRef = useRef<PendingDuration[]>([]);

  const commitNow = useCallback(
    (current: ClipSession, file: string, duration: number, note: string): Promise<void> | null => {
      if (current.file !== file || current.clip === null) return null;
      try {
        const next = patchClipDuration(current.clip, duration);
        return current.commit(next, note).then((result) => {
          if (!result.ok) throw new Error(result.error ?? '写入片段失败');
        });
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    [],
  );

  const commitDuration = useCallback(
    (file: string, duration: number, note: string): Promise<void> => {
      const direct = commitNow(sessionRef.current, file, duration, note);
      if (direct !== null) return direct;
      return new Promise<void>((resolve, reject) => {
        pendingRef.current.push({ file, duration, note, resolve, reject });
      });
    },
    [commitNow],
  );

  useEffect(() => {
    if (session.error !== null) {
      const failed = pendingRef.current;
      pendingRef.current = [];
      for (const item of failed) item.reject(new Error(session.error));
      return;
    }
    if (session.file === null || session.clip === null) return;
    const queue = pendingRef.current;
    const ready = queue.filter((item) => item.file === session.file);
    if (ready.length === 0) return;
    pendingRef.current = queue.filter((item) => item.file !== session.file);
    const latest = ready[ready.length - 1]!;
    for (const item of ready.slice(0, -1)) item.resolve();
    const result = commitNow(session, latest.file, latest.duration, latest.note);
    if (result === null) {
      latest.reject(new Error('片段尚未加载'));
      return;
    }
    result.then(latest.resolve, latest.reject);
  }, [session.file, session.clip, session.error, commitNow]);

  return commitDuration;
}
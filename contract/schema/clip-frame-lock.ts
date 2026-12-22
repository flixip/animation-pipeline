// 帧锁 schema：成对记录两个全局帧的局部时刻，锁定后整体拖动、间隔固定。
import { z } from 'zod';
import { SecsSchema } from './primitives.ts';

export const CoreFrameLockSchema = z
  .object({
    a: SecsSchema,
    b: SecsSchema,
  })
  .strict()
  .superRefine((lock, ctx) => {
    if (!(lock.b > lock.a)) {
      ctx.addIssue({
        code: 'custom',
        path: ['b'],
        message: `锁帧的 b=${lock.b}s 必须大于 a=${lock.a}s`,
      });
    }
  });

export interface FrameLockIssue {
  readonly index: number;
  readonly field: 'a' | 'b';
  readonly message: string;
}

/** 校验锁帧端点是否落在存在区间内（逐条返回 issue，由 ClipInstanceSchema 统一挂 path）。 */
export function frameLockIssues(
  locks: readonly { readonly a: number; readonly b: number }[] | undefined,
  dur: number,
): FrameLockIssue[] {
  const issues: FrameLockIssue[] = [];
  locks?.forEach((lock, index) => {
    for (const field of ['a', 'b'] as const) {
      if (lock[field] > dur + 1e-9) {
        issues.push({
          index,
          field,
          message: `锁帧时刻 ${lock[field]}s 超出存在时长 ${dur}s：锁帧端点必须在存在区间内`,
        });
      }
    }
  });
  return issues;
}
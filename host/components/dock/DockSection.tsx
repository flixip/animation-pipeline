// 通用 dock 分区：统一 `<details class="dock-sect">` + summary 计数 + `.dock-sect-b` 包裹。
//
// 以前各坞手写 details/summary/div；默认展开、计数样式和 testid 都不一致。
// `defaultOpen` 默认 true，不可选操作 / 帮助等需要默认收起的场景显式传 false。
import type { ReactNode } from 'react';
import { HelpTip } from '../ui/HelpTip.tsx';

export interface DockSectionProps {
  readonly title: ReactNode;
  /** 摘要右侧计数；传了才渲染 `· n`。 */
  readonly count?: number | string;
  /** 标题旁的圆形问号帮助：全文放 title 气泡，不占分区正文。 */
  readonly help?: string;
  readonly defaultOpen?: boolean;
  readonly testId?: string;
  /** 额外 class，例如帮助分区用 `paint-help`。 */
  readonly className?: string;
  readonly children?: ReactNode;
}

export function DockSection({
  title,
  count,
  help,
  defaultOpen = true,
  testId,
  className,
  children,
}: DockSectionProps) {
  const cls = className === undefined ? 'dock-sect' : `dock-sect ${className}`;
  return (
    <details className={cls} open={defaultOpen ? true : undefined} data-testid={testId}>
      <summary>
        {title}
        {count === undefined ? null : <span className="skbound-count">· {count}</span>}
        {help === undefined ? null : <HelpTip text={help} testId={testId === undefined ? undefined : `${testId}-help`} />}
      </summary>
      <div className="dock-sect-b">{children}</div>
    </details>
  );
}
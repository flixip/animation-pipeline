// 坞壳：照 draw 的 `section.dock > header.dock-head + .dock-body`（`apps/paint/web/app.css`）。
//
// 折叠状态是**视图态**，放组件自己的 `useState` 是对的（arch-4 G7：useState 只许存视图态）。
// 它不进 store、不进文件——折起来这件事跟工程无关。折叠态记进 localStorage（`ui.dock.<page>.<id>`）。
//
// 显隐不在这里定：绘画台由 `dock-gate` 的注册表说了算（draw 的 `hidden` 那套），
// 闸门为 null（剪辑页 / 没有 Provider）时恒显示。
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Empty } from '../atoms/Empty.tsx';
import { HelpTip } from '../ui/HelpTip.tsx';
import { readStorage, writeStorage } from '../../store/storage.ts';
import { useDockGate } from '../../paint/docks/dock-gate.ts';
import type { PaintDockId } from '../../paint/docks/dock-layout.ts';

const storageKey = (page: string, id: string): string => `ui.dock.${page}.${id}`;

function readOpen(page: string, id: string): boolean {
  return readStorage(storageKey(page, id)) !== '0';
}

export interface DockFrameProps {
  readonly id: string;
  readonly title: string;
  /** 标题行右侧的一行摘要（折叠时也看得见）。 */
  readonly summary?: string;
  /** 标题旁的圆形问号帮助：全文放 title 气泡，不占 dock 正文。 */
  readonly help?: string;
  /** 空态文案；非空时只显示它，不挂子组件。 */
  readonly emptyHint?: string;
  /** 记忆键前缀：绘画台 `paint` / 剪辑页 `clip`。 */
  readonly page?: 'paint' | 'clip';
  readonly children?: ReactNode;
}

export function DockFrame({ id, title, summary, help, emptyHint, page = 'paint', children }: DockFrameProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => !readOpen(page, id));
  const gate = useDockGate();
  const toggle = (): void => {
    const next = !collapsed;
    setCollapsed(next);
    writeStorage(storageKey(page, id), next ? '0' : '1');
  };
  return (
    <section className="dock" data-dock={id} data-open={collapsed ? '0' : '1'} hidden={gate !== null && !gate.isOpen(id as PaintDockId)}>
      <header className="dock-head">
        <span>
          {title}
          {help === undefined ? null : <HelpTip text={help} testId={`dock-${id}-help`} />}
        </span>
        {summary === undefined ? null : <span className="muted">{summary}</span>}
        <button
          type="button"
          className="dock-x"
          data-testid={`dock-${id}-toggle`}
          aria-expanded={!collapsed}
          title={collapsed ? '展开这块' : '折叠这块'}
          onClick={toggle}
        >
          {collapsed ? '+' : '−'}
        </button>
        {gate === null ? null : (
          <button
            type="button"
            className="dock-x"
            data-testid={`dock-${id}-close`}
            title="关闭（从「视图」再打开）"
            onClick={() => gate.close(id as PaintDockId)}
          >
            ×
          </button>
        )}
      </header>
      {collapsed ? null : <div className="dock-body">{emptyHint === undefined ? children : <Empty>{emptyHint}</Empty>}</div>}
    </section>
  );
}
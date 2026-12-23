// 程序化实例专用工具条：只保留预览真正需要的入口（面板开关 / 适配 / 撤销重做）。
// 不再硬套 fig 素材台的 对象·编辑·骨架 / 选择·创建·绑定 / 手绘 那几组按钮。
import { CODE_DOCK_MENU } from '../docks/dock-layout.ts';
import type { PaintDockLayout } from '../docks/dock-layout.ts';

export interface PaintCodeToolbarProps {
  readonly layout: PaintDockLayout;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoBusy: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onFit: () => void;
}

export function PaintCodeToolbar({ layout, canUndo, canRedo, undoBusy, onUndo, onRedo, onFit }: PaintCodeToolbarProps) {
  return (
    <div className="tools code-tools" data-testid="paint-toolbar" data-mode="code">
      <div className="tgroup" data-testid="code-tool-docks">
        {CODE_DOCK_MENU.map((item) => {
          const open = layout.isOpen(item.id);
          return (
            <button
              key={item.id}
              type="button"
              className={open ? 'brush on' : 'brush'}
              data-testid={`code-dock-${item.id}`}
              aria-pressed={open}
              title={open ? `收起「${item.label}」面板` : `展开「${item.label}」面板`}
              onClick={() => layout.toggle(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      <div className="tgroup">
        <button type="button" className="brush" data-testid="paint-fit" title="适配素材（双击画布同一条）" onClick={onFit}>
          适配
        </button>
      </div>
      <div className="tgroup">
        <button
          type="button"
          className="brush"
          data-testid="paint-undo"
          disabled={undoBusy || !canUndo}
          title={canUndo ? '撤销上一步（Ctrl+Z）' : '没有可撤销的步骤（Ctrl+Z）'}
          onClick={onUndo}
        >
          撤销
        </button>
        <button
          type="button"
          className="brush"
          data-testid="paint-redo"
          disabled={!canRedo}
          title={canRedo ? '重做一步（Ctrl+Shift+Z / Ctrl+Y）' : '没有可重做的步骤'}
          onClick={onRedo}
        >
          重做
        </button>
      </div>
    </div>
  );
}
// 音频选择器的工程文件树（只显示音频文件及祖先目录，可折叠单选；双击直接确认）。
import type { AudioTreeNode } from '../../clip/audio-client.ts';

export interface AudioPickerTreeProps {
  readonly nodes: readonly AudioTreeNode[];
  readonly depth: number;
  readonly collapsed: ReadonlySet<string>;
  readonly selected: string;
  readonly onToggle: (path: string) => void;
  readonly onSelect: (path: string) => void;
  readonly onConfirm: (path: string) => void;
}

function countFiles(node: AudioTreeNode): number {
  if (node.type === 'file') return 1;
  return (node.children ?? []).reduce((sum, child) => sum + countFiles(child), 0);
}

export function AudioPickerTree(props: AudioPickerTreeProps) {
  const { nodes, depth, collapsed, selected, onToggle, onSelect, onConfirm } = props;
  return (
    <>
      {nodes.map((node) => {
        if (node.type === 'dir') {
          const isCollapsed = collapsed.has(node.path);
          return (
            <div key={node.path} className="audio-picker-dir" data-path={node.path}>
              <button
                type="button"
                className="audio-picker-dir-btn"
                style={{ paddingLeft: 8 + depth * 14 }}
                onClick={() => onToggle(node.path)}
                title={node.path}
              >
                <span className="audio-picker-chev" aria-hidden="true">
                  {isCollapsed ? '▸' : '▾'}
                </span>
                <span className="audio-picker-dname">{node.name}</span>
                <span className="audio-picker-count">{countFiles(node)}</span>
              </button>
              {isCollapsed ? null : (
                <AudioPickerTree
                  nodes={node.children ?? []}
                  depth={depth + 1}
                  collapsed={collapsed}
                  selected={selected}
                  onToggle={onToggle}
                  onSelect={onSelect}
                  onConfirm={onConfirm}
                />
              )}
            </div>
          );
        }
        const isSelected = selected === node.path;
        return (
          <button
            key={node.path}
            type="button"
            className="audio-picker-item"
            data-testid="audio-picker-file"
            data-path={node.path}
            data-selected={isSelected ? '1' : undefined}
            style={{ paddingLeft: 20 + depth * 14 }}
            title={node.path}
            onClick={() => onSelect(node.path)}
            onDoubleClick={() => onConfirm(node.path)}
          >
            <span className="audio-picker-note" aria-hidden="true">
              ♪
            </span>
            <span className="audio-picker-fname">{node.name}</span>
          </button>
        );
      })}
    </>
  );
}
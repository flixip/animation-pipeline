// 坞的显隐注册表：draw `src/dockRegistry.js` 的 React 版。
//
// 为什么要有这一层：draw 的右坞不是"一堆面板全挂上"，而是**同时只开一张工具面板**，
// 由事件把对应那张唤出来（选点 → 点属性，选边 → 线属性，进骨架 → 骨架树/姿态）。
// 迁移前我们这边是 if(edit)/if(skeleton) 全挂，右栏会同时堆四张卡——2026-12-16 手测
// 说的"全是按钮"有一半是这么来的。
//
// 逐条对照 draw 的 `DOCK_DEF`：
//   group:'tool' 的面板互斥（openDock 时把同组其他关掉）；
//   selection / ref / view / log 不分组，可以和工具面板同时开。
import { useCallback, useState } from 'react';

export type PaintDockId =
  | 'shape'
  | 'edit-point'
  | 'edit-edge'
  | 'edit-face'
  | 'field'
  | 'create'
  | 'brush'
  | 'rigtree'
  | 'rig'
  | 'pose'
  | 'weight'
  | 'layer'
  | 'selection'
  | 'ref'
  | 'view'
  | 'log'
  | 'camera'
  | 'timeline'
  | 'instance'
  | 'clip-info'
  | 'add'
  | 'code-base'
  | 'code-object'
  | 'code-actions'
  | 'code-events'
  | 'code-create';

/** 与 draw 的 `DOCK_DEF[id].group` 一一对应；不在表里的 = 不互斥。 */
const TOOL_GROUP: ReadonlySet<PaintDockId> = new Set<PaintDockId>([
  'shape',
  'edit-point',
  'edit-edge',
  'edit-face',
  'field',
  'create',
  'brush',
  'rigtree',
  'rig',
  'pose',
  'weight',
  'layer',
]);

/** 菜单里的顺序与名字，照 draw 的 `#viewMenu`（那一串 checkbox 的文案）。 */
export const DOCK_MENU: readonly { readonly id: PaintDockId; readonly label: string }[] = [
  { id: 'shape', label: '实例属性' },
  { id: 'edit-point', label: '点属性' },
  { id: 'edit-edge', label: '线属性' },
  { id: 'edit-face', label: '面属性' },
  { id: 'field', label: '引力场' },
  { id: 'create', label: '创建几何' },
  { id: 'brush', label: '手绘笔刷' },
  { id: 'rigtree', label: '骨架树' },
  { id: 'rig', label: '骨架结构' },
  { id: 'pose', label: '姿态' },
  { id: 'weight', label: '归点' },
  { id: 'layer', label: '图层属性' },
  { id: 'selection', label: '选中' },
  { id: 'ref', label: '参考图' },
  { id: 'view', label: '显示 / 视图' },
  { id: 'log', label: '日志' },
];

/** 剪辑区独立坞列：默认开「显示 / 视图」+ 底栏「时间轴」；日志 / 摄像机从「视图」菜单勾出。 */
export const CLIP_DOCK_INITIAL: readonly PaintDockId[] = ['view', 'timeline'];
export const CLIP_DOCK_MENU: readonly { readonly id: PaintDockId; readonly label: string }[] = [
  { id: 'add', label: '添加' },
  { id: 'clip-info', label: '片段属性' },
  { id: 'instance', label: '实例属性' },
  { id: 'pose', label: '姿态通道' },
  { id: 'view', label: '显示 / 视图' },
  { id: 'timeline', label: '时间轴' },
  { id: 'log', label: '日志' },
  { id: 'camera', label: '摄像机' },
];

/** 程序化实例专用坞：对象（视窗）/ 属性（连续属性）/ 动作 / 事件 / 创建动作（独立草稿 dock）。 */
export const CODE_DOCK_MENU: readonly { readonly id: PaintDockId; readonly label: string }[] = [
  { id: 'code-object', label: '对象' },
  { id: 'code-base', label: '属性' },
  { id: 'code-actions', label: '动作' },
  { id: 'code-events', label: '事件' },
  { id: 'code-create', label: '创建' },
];
export const CODE_DOCK_IDS: readonly PaintDockId[] = CODE_DOCK_MENU.map((item) => item.id);

/** 启动时开着的：draw 的 index.html 里每张 dock 都写了 `hidden`，即默认全关，
 *  由 setMode 把「实例属性」打开；「显示 / 视图」也要从菜单手动打开。 */
const INITIAL: readonly PaintDockId[] = ['shape'];

/** shape ↔ selection：一个是单块属性，一个是多选替换坞，不能并排挂着。
 *  程序化实例里「对象」与「属性」同理：对象改视窗 placement，属性改连续属性 / 动作状态，互斥显示。 */
function closePair(id: PaintDockId, prev: readonly PaintDockId[]): readonly PaintDockId[] {
  if (id === 'shape') return prev.filter((item) => item !== 'selection');
  if (id === 'selection') return prev.filter((item) => item !== 'shape');
  if (id === 'code-object') return prev.filter((item) => item !== 'code-base');
  if (id === 'code-base') return prev.filter((item) => item !== 'code-object');
  return prev;
}

export interface PaintDockLayout {
  readonly isOpen: (id: PaintDockId) => boolean;
  readonly open: (id: PaintDockId) => void;
  readonly close: (id: PaintDockId) => void;
  readonly toggle: (id: PaintDockId) => void;
  /** 坞空了就不占画布（draw 里全 hidden 就是这个效果）。 */
  readonly closeAll: () => void;
  readonly openIds: readonly PaintDockId[];
}

/**
 * 坞的显隐。**不落 localStorage**：draw 也不记（它每次启动都从"全关 + 按态打开"开始），
 * 记下来反而会让"事件唤出"变成"上次关过的永远不出现"。
 */
export function useDockLayout(initial: readonly PaintDockId[] = INITIAL): PaintDockLayout {
  const [ids, setIds] = useState<readonly PaintDockId[]>(initial);
  const open = useCallback((id: PaintDockId) => {
    setIds((prev) => {
      if (prev.includes(id)) return prev;
      const base = closePair(id, prev);
      const kept = TOOL_GROUP.has(id) ? base.filter((item) => !TOOL_GROUP.has(item)) : base;
      return [...kept, id];
    });
  }, []);
  const close = useCallback((id: PaintDockId) => {
    setIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : prev));
  }, []);
  const toggle = useCallback((id: PaintDockId) => {
    setIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      const base = closePair(id, prev);
      const kept = TOOL_GROUP.has(id) ? base.filter((item) => !TOOL_GROUP.has(item)) : base;
      return [...kept, id];
    });
  }, []);
  const closeAll = useCallback(() => setIds([]), []);
  const isOpen = useCallback((id: PaintDockId) => ids.includes(id), [ids]);
  return { isOpen, open, close, toggle, closeAll, openIds: ids };
}
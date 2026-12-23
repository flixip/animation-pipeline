// 「坞自己跳出来」的规则表：draw `src/modes.js` + `selection.js` 里那一串 openDock/closeDock 的合并版。
//
// 做法上跟 draw 有一处不同：draw 是在**动作发生的地方**直接调 openDock；这边状态分散在十几个
// hook 里，所以改成"状态签名变了才跑一次"。效果一样（选点就把点属性顶上来），但有两个好处：
//   1. 用户手动关掉某张卡后，只要什么都没变，它不会自己弹回来（draw 也是这个行为）；
//   2. 换选择 / 换模式时一定重算，跟 draw 的调用点一一对应。
import { useEffect, useRef } from 'react';
import type { PaintDockLayout } from './dock-layout.ts';
import type { PaintMode } from '../hooks/paint-keys.ts';
import type { PaintState } from '../PaintShell.tsx';

export interface DockEventState {
  readonly mode: PaintMode;
  readonly editSub: 'point' | 'edge' | 'face' | 'bone';
  readonly skeletonTab: 'tree' | 'pose';
  readonly part: string | null;
  readonly point: number | null;
  readonly edgeCount: number;
  readonly faceCount: number;
  readonly partCount: number;
  readonly boneCount: number;
  readonly fieldOn: boolean;
  /** 「创建」开着（工具条那颗点亮）：哪怕还没挑类型、没有待定件，坞也得摆着让人选。 */
  readonly createOpen: boolean;
  readonly createTool: string | null;
  /** 有没有待定实例（还没写盘那一件）：有就必须把「创建几何」顶上来，否则用户找不到「完成」。 */
  readonly createPending: boolean;
  readonly brushOn: boolean;
  readonly weightOn: boolean;
  /** 当前选中的程序化实例 kind；非空时走专用坞，不套用 fig 的对象/编辑/骨架规则。 */
  readonly codeKind: string | null;
}

/** 从台面状态挑出坞事件表的入参（字段口径见上；原来内联在 `PaintArea` 里）。 */
export function dockEventStateOf(paint: PaintState): DockEventState {
  return {
    mode: paint.mode,
    editSub: paint.editSub,
    skeletonTab: paint.skeletonTab,
    part: paint.part,
    point: paint.point,
    edgeCount: paint.edges.length,
    faceCount: paint.faces.length,
    partCount: paint.selParts.length,
    boneCount: paint.selBones.length,
    fieldOn: paint.fieldOn,
    createOpen: paint.createOpen,
    createTool: paint.createTool,
    createPending: paint.pending !== null,
    // 手绘坞：编辑态要求"选中有落点的部件"且笔/橡皮开着；对象态只要笔开着（画完新建一件）。
    // 原来这里比的是 `createTool === 'brush'`——`PaintCreateTool` 里没有 'brush'，那个比较恒 false，
    // 笔刷坞在编辑态其实一直没被这条打开过。
    brushOn: paint.brush !== undefined && (paint.mode !== 'edit' || paint.part !== null) && (paint.brush.active || paint.brush.eraseActive),
    weightOn: paint.weight.active,
    codeKind: paint.scene.found?.proto.engine === 'code' ? paint.scene.found.proto.kind : null,
  };
}

const EDIT_DOCKS = ['edit-point', 'edit-edge', 'edit-face'] as const;
const RIG_DOCKS = ['rigtree', 'rig', 'pose', 'weight'] as const;

/**
 * 一次状态变化对应一次的坞开合。照 draw：
 *   对象态        → 只有「实例属性」；多选时换成「选中」
 *   编辑·点/线/面 → 对应那张属性坞（互斥组里其它全关）
 *   编辑·骨       → 骨架树 + 骨架结构；多骨只留「选中」
 *   骨架态        → 树页给骨架树、姿态页给姿态
 *   工具           → 引力场 / 创建几何 / 手绘 / 归点 各开自己那张（同组会顶掉上一张）
 */
function applyDocks(layout: PaintDockLayout, s: DockEventState): void {
  if (s.codeKind !== null) {
    // 程序化实例只有对象 / 属性 / 动作 / 事件四张专用坞；开合由专门事件和用户手动控制。
    layout.close('shape');
    layout.close('selection');
    for (const id of EDIT_DOCKS) layout.close(id);
    for (const id of RIG_DOCKS) layout.close(id);
    return;
  }
  if (s.mode === 'object') {
    layout.close('rigtree');
    layout.close('rig');
    layout.close('pose');
    layout.close('weight');
    for (const id of EDIT_DOCKS) layout.close(id);
    if (s.partCount + s.boneCount > 1) {
      layout.close('shape');
      layout.open('selection');
    } else {
      layout.close('selection');
      layout.open('shape');
    }
  } else if (s.mode === 'edit' && s.editSub === 'bone') {
    layout.close('shape');
    for (const id of EDIT_DOCKS) layout.close(id);
    // draw `enterEditBone`（modes.js:65）：只开「骨架结构」，并先关掉「骨架树」。
    // 两张都在 TOOL_GROUP 里互斥，同时 open 的结果是后一个把前一个顶掉（只剩 rigtree）。
    layout.close('rigtree');
    if (s.boneCount > 1 && s.partCount === 0) {
      layout.close('rig');
      layout.open('selection');
    } else {
      layout.close('selection');
      layout.open('rig');
    }
  } else if (s.mode === 'edit') {
    layout.close('shape');
    layout.close('selection');
    for (const id of RIG_DOCKS) layout.close(id);
    // 分支已经排掉 bone，剩下的三个子态一一对应一张属性坞
    layout.open(s.editSub === 'edge' ? 'edit-edge' : s.editSub === 'face' ? 'edit-face' : 'edit-point');
  } else if (s.mode === 'skeleton') {
    layout.close('shape');
    layout.close('selection');
    for (const id of EDIT_DOCKS) layout.close(id);
    layout.close('weight');
    if (s.skeletonTab === 'tree') {
      layout.close('pose');
      layout.open('rigtree');
    } else {
      layout.close('rigtree');
      layout.open('pose');
    }
  }
  // 工具型面板压在模式之上：创建 / 手绘 / 引力场 / 归点 开着就必须看得见
  // 待定实例也算"创建开着"——那件还没落盘，完成 / 取消两颗按钮就在这张坞里。
  if (s.createTool === 'brush' || s.brushOn) layout.open('brush');
  else if (s.createOpen || s.createTool !== null || s.createPending) layout.open('create');
  else layout.close('create');
  if (s.fieldOn) layout.open('field');
  else layout.close('field');
  // 归点笔刷开着时把归点坞顶上来；手刷退出后坞不强行关（里面还有半径等 range 控件，
  // 用户手动关坞才由 `offToolsOnClose` 退笔刷）。离开编辑·骨架时上面各分支已收掉它。
  if (s.weightOn) layout.open('weight');
  // 编辑态里手绘坞还要求"选中有落点的部件"；对象态没有落点概念，画笔一开就留着
  // （对象态手绘是"画完新建一件"，2026-12-17 从「创建几何」坞里拆出来后归这里管）。
  if (s.mode === 'edit' && s.part === null) layout.close('brush');
}

export function useDockEvents(layout: PaintDockLayout, state: DockEventState): void {
  const prev = useRef<string>('');
  const codeRef = useRef<string | null>(null);
  const key = [
    state.codeKind ?? '-',
    state.mode,
    state.editSub,
    state.skeletonTab,
    state.part ?? '-',
    state.point ?? '-',
    state.edgeCount,
    state.faceCount,
    state.partCount,
    state.boneCount,
    state.fieldOn ? 'f1' : 'f0',
    state.createOpen ? 'c1' : 'c0',
    state.createTool ?? '-',
    state.createPending ? 'p1' : 'p0',
    state.brushOn ? 'b1' : 'b0',
    state.weightOn ? 'w1' : 'w0',
  ].join('|');
  useEffect(() => {
    if (state.codeKind !== null && codeRef.current !== state.codeKind) {
      codeRef.current = state.codeKind;
      // 对象 ↔ 属性互斥：默认展开属性；创建动作 dock 仅在顶部「创建」/ 动作行编辑时再开。
      layout.close('code-object');
      layout.close('code-create');
      layout.open('code-base');
      layout.open('code-actions');
      layout.open('code-events');
      return;
    }
    if (state.codeKind === null) codeRef.current = null;
    if (key === prev.current) return;
    prev.current = key;
    applyDocks(layout, state);
    // state 的每个字段都已进 key，这里只按 key 跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
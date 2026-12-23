// 「视图」菜单里哪些面板在当前状态打得开（2026-12-17 口径：不可打开的要置灰、不可勾选）。
//
// 判据照「这张面板在哪个态被挂出来」写（PaintDocks / ObjectDocks / EditDocks / SkeletonPanels）：
// 状态里挂不出来的面板，从「视图」硬勾也没东西可显示，只会把 layout 状态弄脏。
import type { PaintDockId } from './dock-layout.ts';

export interface DockState {
  readonly mode: 'object' | 'edit' | 'skeleton';
  readonly editSub: 'point' | 'edge' | 'face' | 'bone';
  readonly skeletonTab: 'tree' | 'pose';
  readonly part: string | null;
  /** 选中的是不是几何实例（有点 / 线 / 面，见契约 PART_KIND_META.geometry）。 */
  readonly partGeometry: boolean;
  /** 选中的部件能不能在编辑态续画笔迹（几何挂笔 / 手绘追加）。 */
  readonly partBrushEdit: boolean;
  readonly selParts: number;
  readonly selBones: number;
  /** 有还没完成的待定创建件：这时「实例属性」让位给创建坞。 */
  readonly hasPending: boolean;
  /** 剪辑区（`area === 'clip'`）：这里的坞菜单只有剪辑相关的几张，"姿态通道"等按剪辑口径放行。 */
  readonly clip?: boolean;
}

/** 多选坞（「选中」）什么时候顶掉「实例属性」（同 paint-right-props 的 selectionDockOf）。 */
function selectionShown(s: DockState): boolean {
  return s.selParts + s.selBones > 1 || (s.mode === 'object' && s.selBones > 0);
}

export function dockAvailable(id: PaintDockId, s: DockState): boolean {
  switch (id) {
    case 'shape':
      return s.mode === 'object' && !s.hasPending && !selectionShown(s);
    case 'selection':
      return selectionShown(s);
    case 'create':
      return s.mode === 'object';
    case 'brush':
      return s.mode === 'object' || (s.mode === 'edit' && s.part !== null && s.partBrushEdit);
    case 'edit-point':
      return s.mode === 'edit' && s.editSub === 'point' && s.partGeometry;
    case 'edit-edge':
      return s.mode === 'edit' && s.editSub === 'edge' && s.partGeometry;
    case 'edit-face':
      return s.mode === 'edit' && s.editSub === 'face' && s.partGeometry;
    case 'field':
      return s.mode === 'edit' && s.editSub !== 'bone' && s.part !== null && s.partGeometry;
    case 'rigtree':
      return (s.mode === 'skeleton' && s.skeletonTab === 'tree') || (s.mode === 'edit' && s.editSub === 'bone');
    case 'pose':
      return s.clip === true || (s.mode === 'skeleton' && s.skeletonTab === 'pose');
    case 'clip-info':
      return true;
    case 'rig':
      return s.mode === 'edit' && s.editSub === 'bone';
    case 'weight':
      return s.mode === 'edit' && s.editSub === 'bone';
    case 'layer':
    case 'ref':
    case 'view':
    case 'log':
    case 'camera':
    case 'timeline':
    case 'instance':
    case 'add':
    case 'code-base':
    case 'code-object':
    case 'code-actions':
    case 'code-events':
    case 'code-create':
      return true;
  }
}
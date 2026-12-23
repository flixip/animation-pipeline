// B8e · 绘画台：**这份素材**的台面（draw 原样的那一半），不知道"段 / 时间轴 / 播放 / 实例"。
// 素材 = 本工程里的一份原型（`proto.json`），每份素材自己一张骨；一工程多素材由**选择**解决。
// 剪辑从工程拿素材、按 `pose:<骨>` 编排，是另一页（用户第 4 次讲的职责线）。
import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { useSnap } from '../store/useSnap.ts';
import { sceneStore } from '../scene-store.ts';
import { useSceneLoad } from '../app/hooks/useSceneLoad.ts';
import { stagePropsOf } from './canvas/paint-stage-props.ts';
import { PaintDocks, PaintStage, PaintStatusBar, PaintToolbar } from './PaintChrome.tsx';
import { PageOverlays } from '../components/ui/PageOverlays.tsx';
import { docksPropsOf } from './docks/paint-right-props.tsx';
import { PaintSideBlock } from './docks/PaintSideBlock.tsx';
import { useDocksTop } from './hooks/useDocksTop.ts';
import { useDockLayout } from './docks/dock-layout.ts';
import type { PaintDockLayout } from './docks/dock-layout.ts';
import { dockEventStateOf, useDockEvents } from './docks/dock-events.ts';
import { DockMenu } from './docks/DockMenu.tsx';
import { dockMenuStateOf, offToolsOnClose, toolbarPropsOf } from './docks/paint-toolbar-model.ts';
import { PaintCodeToolbar } from './code/PaintCodeToolbar.tsx';
import { hintOf, statusOf } from './ops/paint-status.ts';
import { usePaintLab } from './hooks/usePaintLab.ts';
import { usePaintState } from './hooks/usePaintState.ts';
import type { PaintState } from './hooks/usePaintState.ts';
export type { PaintState };

/** 左侧栏与拖宽把手：宽度沿用 `--side-w` 供收起位移复用。 */
function PaintLeftDock({ paint }: { readonly paint: PaintState }) {
  const { open, view } = paint;
  return (
    <div
      className={open ? 'leftdock' : 'leftdock panel-closed'}
      style={{ '--side-w': `${paint.sideW.width}px` } as CSSProperties}
    >
      <PaintSideBlock paint={paint} />
      {open ? (
        <div
          className="paint-side-resize"
          data-testid="paint-side-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="调整侧栏宽度"
          title="拖动调整侧栏宽度"
          onPointerDown={paint.sideW.onGripDown}
        />
      ) : null}
    </div>
  );
}

export function PaintShell() {
  const state = useSnap(sceneStore, (snapshot) => snapshot);
  useSceneLoad(state.root);
  const hasRoot = state.root !== null && !state.loading && state.error === null;
  return hasRoot ? <PaintArea key={state.root} /> : <PaintEarly />;
}

/**
 * 没有工程 / 正在读 / 读失败。工程打开与新建统一走顶栏「工程」dock → 全局 modal；
 * 这里只留一句占位提示（首屏没有工程时 AppShell 会直接弹 modal 盖在上面）。
 */
export function PaintEarly() {
  const state = useSnap(sceneStore, (snapshot) => snapshot);
  if (state.root === null) {
    return (
      <div className="shell" data-testid="paint-shell" data-state="no-root">
        <main className="anim-empty">还没有打开工程：点左上角「工程」打开或新建工程。</main>
      </div>
    );
  }
  return (
    <div className="shell" data-testid="paint-shell" data-state={state.loading ? 'loading' : 'error'}>
      <main>{state.loading ? `读取 ${state.root} …` : `读不进来：${state.error}`}</main>
    </div>
  );
}

/**
 * 台面本体：把 `usePaintState` 那一包交给唯一左侧栏 / 工具条 / 画布 / 右侧坞。
 * 快捷键与按钮同源：Tab 对象↔编辑，Esc 逐级退，1 进编辑（draw 的 Tab / Esc / 1/2/3，见 draw-interact §10）。
 *
 * 导出给 `AppShell`：区域切换只换这一块，读盘（`/scene`）在壳里做一次。
 */
export function PaintArea() {
  const paint = usePaintState();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  useDocksTop(wrapRef);
  const docks = useDockLayout();
  useDockEvents(docks, dockEventStateOf(paint));
  const { view, open, setOpen, bone, part, mode, scene, editSub, bindPick, superPick, addMode, draftStatus, draftDirty, pending, boneChain, pull, pullMsg, undoStatus } = paint;
  const { current } = scene;
  // M3-10 日志：状态栏每出一条新话就记一条（失败句自动带 bad 标记，这里只递文案）。
  const statusText = draftStatus ?? (boneChain.count > 0 ? `骨链：${boneChain.count} 点 · 未保存（完成才写盘）` : pending !== null ? `已生成「${pending.part.name ?? pending.id}」 · 未保存（完成才写盘）` : draftDirty ? '编辑中 · 未保存（点「完成」才写盘）' : (undoStatus ?? pullMsg ?? paint.createNote ?? statusOf(paint)));
  const pushLog = paint.log.push;
  // 写盘那句话在 `useBoneEdit` 里更细（"已删部件 board"），状态栏只显示兜底文案；
  // 两处都递进来，日志才看得出"这一步到底写了什么"。
  const codeMode = scene.found?.proto.engine === 'code';
  const hint = codeMode
    ? '点选实例后拖 bbox / 四角 / 圆点调视窗 · 对象状态里开启鼠标事件调试'
    : hintOf(mode, editSub, addMode, bindPick, superPick, pull !== null, paint.bindPickMode);
  const shownStatus = codeMode
    ? (paint.code.loadError ?? (paint.code.material === null ? '正在加载程序化实例…' : '程序化实例预览'))
    : statusText;
  const detail = paint.bones.status;
  useEffect(() => { pushLog(statusText); }, [statusText, pushLog]);
  useEffect(() => { if (detail !== undefined) pushLog(detail); }, [detail, pushLog]);
  usePaintLab(paint, docks);
  return (
    <div
      ref={wrapRef}
      className="wrap studio"
      data-testid="paint-shell"
      data-state="ready"
      data-kind={current ?? ''}
      data-bone={bone ?? ''}
      data-part={part ?? ''}
      data-mode={mode}
      data-area="paint"
      data-side={open ? view : 'closed'}
      data-tree={open ? 'on' : 'off'}
      data-resizing={paint.sideW.dragging ? '1' : undefined}
    >
      <PaintLeftDock paint={paint} />
      <main id="cvBox" data-area="paint">
        <button
          type="button"
          className="paint-side-reopen"
          data-testid="paint-side-open"
          title="展开侧栏（Ctrl+B）"
          onClick={() => setOpen(true)}
        >
          侧栏 <span aria-hidden="true">›</span>
        </button>
        <PaintToolbarBlock paint={paint} docks={docks} />
        <PaintStageBlock paint={paint} />
        <PaintStatusBar hint={hint} status={shownStatus} />
      </main>
      <PaintRight paint={paint} docks={docks} />
      <PageOverlays />
    </div>
  );
}

/** 工具条与「视图」菜单：props 拼装在 `paint-toolbar-model.ts`，这里只负责把菜单节点挂回去。 */
function PaintToolbarBlock({ paint, docks }: { readonly paint: PaintState; readonly docks: PaintDockLayout }) {
  if (paint.scene.found?.proto.engine === 'code') {
    return (
      <PaintCodeToolbar
        layout={docks}
        canUndo={paint.canUndo}
        canRedo={paint.canRedo}
        undoBusy={paint.undoBusy}
        onUndo={paint.undo}
        onRedo={paint.redo}
        onFit={paint.fit}
      />
    );
  }
  return (
    <PaintToolbar
      {...toolbarPropsOf(paint)}
      dockMenu={
        <DockMenu
          layout={docks}
          state={dockMenuStateOf(paint)}
          onClosed={(id) => offToolsOnClose(paint, id)}
        />
      }
    />
  );
}

/** 画布这一块：props 的拼装搬到 `paint-stage-props.ts`，这里只负责挂上去。 */
function PaintStageBlock({ paint }: { readonly paint: PaintState }) {
  return <PaintStage {...stagePropsOf(paint)} pullMode={paint.pull !== null} onPullPart={paint.pullPart} />;
}

/** 右侧坞列（工程 modal 已上移到 AppShell 全局层，不再挂在这里）。 */
function PaintRight({ paint, docks }: { readonly paint: PaintState; readonly docks: PaintDockLayout }) {
  return <PaintDocks {...docksPropsOf(paint, docks)} onCloseDock={(id) => offToolsOnClose(paint, id)} />;
}

// 绘画区的唯一侧栏：外框照 draw 的 `aside.side.left`（`.panel-body` 内滚动），
// 两个层级：素材清单 → 点击某份素材进入它的图层（素材内部的部件树），顶部「‹ 素材」返回。
//
// 工程级动作（打开 / 新建 / 另存）统一在顶栏「工程」dock，不再占侧栏。
//
// 收起照 draw：底栏 `.panel-foot` 里一颗「收起 ‹」，收放由外层 `.leftdock.panel-closed` 决定
// （滑到左边 + 让出宽度）；收起后画布左上角有「侧栏 ›」重新展开，Ctrl+B 也仍可用。
import { PaintLayers } from './PaintLayers.tsx';
import { PaintAssets } from './PaintAssets.tsx';
import { assetsOf, layersOf, sideViewFor } from './paint-side-model.ts';
import type { PaintSideProps } from './paint-side-model.ts';

/** 底栏那句话照 draw 的 `SIDE_NOTE`：说清这一栏的常用手法，不用长句。 */
const SIDE_NOTE = {
  assets: '单击选中 / 双击改名 · code 在右栏操作',
  layers: '拖动排序；整层不透明度在下面',
} as const;

export function PaintSide(props: PaintSideProps) {
  const assets = assetsOf(props);
  const view = sideViewFor(props.state, props.current ?? props.kind, props.view);
  return (
    <aside className="side left" data-testid="paint-side" data-view={view}>
      <div className="panel-body">
        {view === 'assets' ? <PaintAssets {...assets} /> : null}
        {view === 'layers' ? <PaintLayers {...layersOf(props)} /> : null}
      </div>
      <div className="panel-foot">
        <span className="panel-foot-note">{SIDE_NOTE[view]}</span>
        <button type="button" className="panel-collapse" data-testid="paint-side-collapse" title="收起左栏（Ctrl+B）" onClick={props.onCollapse}>
          收起 <span aria-hidden="true">‹</span>
        </button>
      </div>
    </aside>
  );
}
// 右侧面板在「没选中实例」时显示的东西：片段级参数（时长 / 出口）+ 工程级输出（画幅 / fps）。
//
// 为什么住右侧面板而不是另开设置弹窗：这几项改完要立刻在时间轴（尺子长度）/ 画布（适配比例）上看见结果；
// 选中实例时让位给实例属性，省掉一块常驻面板。写盘：片段走 clip 文档，工程输出走 project.json。
import { useEffect, useState } from 'react';
import type { ClipCore } from '../../contract/schema/clip-core.ts';
import type { Project } from '../../contract/schema/project.ts';
import { DEFAULT_FPS } from '../../contract/schema/project.ts';
import { CoreEditError, MIN_DUR, patchClipDuration, patchClipExit } from '../app/core-edit.ts';
import { beatRound, DEFAULT_BEAT_BPM } from '../../runtime/beat.ts';
import {
  BPM_MAX,
  BPM_MIN,
  autoFillBeatTimesForClip,
  patchProjectAddBeat,
  patchProjectAutoFillClipBeats,
  patchProjectBpm,
  patchProjectClearBeats,
  patchProjectGenerateBeats,
  patchProjectRemoveBeat,
  patchProjectSetBeatLoop,
} from './beat-ops.ts';
import { ProjectEditError, patchProjectFps, patchProjectOutput, roundT } from './clip-ops.ts';
import { patchClipBackground, patchClipTransition, TRANSITION_LABEL } from './clip-transition.ts';
import { NumField } from './NumField.tsx';
import { clipEffectiveEnd, clipMinDuration } from './clip-meta.ts';
import { ExportHtmlBox } from '../components/clip/ExportHtmlBox.tsx';
import type { HtmlExportResult } from '../store/fsClient.ts';
export interface ClipPanelProps {
  readonly clip: ClipCore | null;
  readonly project: Project;
  /** 当前片段是不是全片第一段（第一段没有上一段，入口转场不生效）。 */
  readonly isFirst?: boolean;
  readonly onClipCommit: (next: ClipCore, note: string) => void;
  readonly onProjectCommit: (next: Project) => Promise<string>;
  /** 右栏数值输入实时预览（不落盘）：传下一份 clip / project，`null` 撤掉预览。 */
  readonly onClipPreview?: (next: ClipCore | null) => void;
  readonly onProjectPreview?: (next: Project | null) => void;
  /** 收起右栏（按钮放在面板顶部）。 */
  readonly onCollapse?: () => void;
  /** 成片编译导出（视频播放器 / PPT 播放器单 HTML）；不传就不显示导出区。 */
  readonly onExportHtml?: (player: 'video' | 'ppt') => Promise<HtmlExportResult>;
  /** 节拍区：全片总时长（全局秒）、当前播放头（全局秒）、选中的拍点（全局秒）。 */
  readonly filmTotal?: number;
  readonly filmT?: number;
  readonly selectedBeatAt?: number | null;
  readonly onSelectBeat?: (at: number | null) => void;
  /** 当前片段在成片里的序号（首页不吃入口转场）与全局起点秒数：自动补拍换算项目拍点用。 */
  readonly clipIndex?: number;
  readonly clipStart?: number;
}

type Where = 'clip' | 'project';

/** `<input type="color">` 只认 #rrggbb；接收 #rgb / #rrggbb，否则回退到工程背景。 */
const hex6Of = (color: string | undefined, fallback: string): string => {
  const raw = (color ?? '').trim();
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
  if (m === null) return hex6Of(fallback, '#151920');
  const h = m[1] as string;
  return h.length === 3 ? `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}` : `#${h}`;
};

export function ClipPanel({
  clip,
  project,
  isFirst = false,
  onClipCommit,
  onProjectCommit,
  onClipPreview,
  onProjectPreview,
  onCollapse,
  onExportHtml,
  filmTotal = 0,
  filmT = 0,
  selectedBeatAt = null,
  onSelectBeat,
  clipIndex = 0,
  clipStart = 0,
}: ClipPanelProps) {
  const [notice, setNotice] = useState<{ where: Where; text: string } | null>(null);
  const [receipt, setReceipt] = useState('');
  const clipId = clip?.id ?? '';

  // 换片段：上一个片段的回执 / 报错不带过来。
  useEffect(() => {
    setNotice(null);
    setReceipt('');
  }, [clipId]);

  const runClip = (make: () => ClipCore, note: string): boolean => {
    try {
      const next = make();
      setNotice(null);
      onClipCommit(next, note);
      return true;
    } catch (error) {
      if (!(error instanceof CoreEditError)) throw error;
      onClipPreview?.(null);
      setNotice({ where: 'clip', text: error.message });
      return false;
    }
  };

  /** 输入中的实时预览：只把合法中间态交给上层改内存，不写盘；不合法就保持上一份合法预览。 */
  const previewClip = (make: () => ClipCore): void => {
    if (onClipPreview === undefined) return;
    try {
      onClipPreview(make());
    } catch (error) {
      if (!(error instanceof CoreEditError)) throw error;
    }
  };

  const previewProject = (make: () => Project): void => {
    if (onProjectPreview === undefined) return;
    try {
      onProjectPreview(make());
    } catch (error) {
      if (!(error instanceof ProjectEditError)) throw error;
    }
  };

  const runProject = (make: () => Project): boolean => {
    let next: Project;
    try {
      next = make();
    } catch (error) {
      if (error instanceof ProjectEditError) {
        onProjectPreview?.(null);
        setNotice({ where: 'project', text: error.message });
        return false;
      }
      throw error;
    }
    setNotice(null);
    setReceipt('');
    onProjectCommit(next)
      .then((text) => setReceipt(text))
      .catch((error: unknown) => {
        setNotice({ where: 'project', text: error instanceof Error ? error.message : String(error) });
      });
    return true;
  };

  if (clip === null) {
    return (
      <aside className="clip-side" data-testid="clip-panel" data-empty="1">
        <div className="clip-side-head">
          <span>片段属性</span>
          {onCollapse === undefined ? null : (
            <button type="button" className="clip-fold-btn clip-side-fold" title="收起右栏" onClick={onCollapse}>
              ›
            </button>
          )}
        </div>
        <p className="clip-side-empty">选一段剪辑（左栏「片段」），或点「＋ 新建」。</p>
      </aside>
    );
  }

  const exit = clip.exit;
  const fps = project.fps ?? DEFAULT_FPS;
  const beats = project.beats?.beats ?? [];
  const bpm = project.beats?.bpm ?? DEFAULT_BEAT_BPM;
  const hasSelectedBeat =
    selectedBeatAt !== null && beats.some((beat) => Math.abs(beat.at - selectedBeatAt) <= 1e-4);
  const selectedBeat = hasSelectedBeat ? beats.find((beat) => Math.abs(beat.at - selectedBeatAt!) <= 1e-4) : undefined;
  const beatAtPlayhead = beatRound(Math.min(Math.max(filmT, 0), Math.max(filmTotal, 0)));

  return (
    <aside className="clip-side" data-testid="clip-panel">
      <div className="clip-side-head">
        <span className="clip-side-id" title={clip.id}>
          {clip.id}
        </span>
        <span className="clip-side-kind">片段</span>
        {onCollapse === undefined ? null : (
          <button type="button" className="clip-fold-btn clip-side-fold" title="收起右栏" onClick={onCollapse}>
            ›
          </button>
        )}
      </div>

      <section className="ci-sec">
        <div className="ci-sec-title">片段</div>
        <div className="ci-line">
          <span className="ci-label">时长</span>
          <NumField
            value={clip.duration}
            step={0.5}
            min={clipMinDuration(clip)}
            title={`整段片子的长度（秒）；有效内容到 ${clipEffectiveEnd(clip).toFixed(2)}s，最短可缩到 ${clipMinDuration(clip).toFixed(2)}s`}
            onPreview={(next) => previewClip(() => patchClipDuration(clip, next))}
            onCancel={() => onClipPreview?.(null)}
            onCommit={(next) => runClip(() => patchClipDuration(clip, next), `片段时长 ${next}s`)}
          />
          <span className="ci-unit">s · 有效 {clipEffectiveEnd(clip).toFixed(2)}s</span>
        </div>
        <div className="ci-line">
          <span className="ci-label">背景</span>
          <input
            type="color"
            value={hex6Of(clip.background, project.background ?? '#151920')}
            data-testid="clip-background"
            title="这一段的画布背景色（覆盖工程背景）"
            onChange={(event) => runClip(() => patchClipBackground(clip, event.target.value), `片段背景 ${event.target.value}`)}
          />
          {clip.background === undefined ? (
            <span className="ci-unit">跟随工程</span>
          ) : (
            <button
              type="button"
              className="clip-btn clip-btn-ghost"
              data-testid="clip-background-reset"
              title="清掉本段背景覆盖，回到工程背景"
              onClick={() => runClip(() => patchClipBackground(clip, null), '片段背景跟随工程')}
            >
              跟随工程
            </button>
          )}
        </div>
        <div className="ci-line">
          <span className="ci-label">出口</span>
          <select
            value={exit.kind}
            onChange={(event) => {
              const kind = event.target.value;
              if (kind === 'cut') {
                runClip(() => patchClipExit(clip, { kind: 'cut' }), '出口：切');
              } else {
                const dur = roundT(Math.min(clip.duration, 0.5));
                runClip(() => patchClipExit(clip, { kind: 'fade', dur }), `出口渐出 ${dur}s`);
              }
            }}
          >
            <option value="cut">切（cut）</option>
            <option value="fade">渐出（fade）</option>
          </select>
        </div>
        {exit.kind === 'fade' ? (
          <div className="ci-line">
            <span className="ci-label">渐出</span>
            <NumField
              value={exit.dur}
              step={0.1}
              min={MIN_DUR}
              max={clip.duration}
              title="片尾最后多少秒淡出"
              onPreview={(next) => previewClip(() => patchClipExit(clip, { kind: 'fade', dur: next }))}
              onCancel={() => onClipPreview?.(null)}
              onCommit={(next) => runClip(() => patchClipExit(clip, { kind: 'fade', dur: next }), `出口渐出 ${next}s`)}
            />
            <span className="ci-unit">s</span>
          </div>
        ) : null}
        <p className="ci-note">时长 = 整段片子多长；缩短时不能把实例或出口渐出截断。出口渐出 = 片尾最后 N 秒整段淡出。</p>
        {notice?.where === 'clip' ? (
          <p className="ci-note ci-warn" role="alert">
            {notice.text}
          </p>
        ) : null}
      </section>

      <section className="ci-sec">
        <div className="ci-sec-title">
          入口转场 <span className="ci-sec-sub">{isFirst ? '第一段 · 不生效' : '从上一段切进来'}</span>
        </div>
        <div className="ci-line">
          <span className="ci-label">方式</span>
          <select
            value={clip.transitionIn?.kind ?? 'none'}
            disabled={isFirst}
            title={isFirst ? '第一段前面没有片段，入口转场不生效' : '从上一段切进本段时怎么过'}
            onChange={(event) => {
              const kind = event.target.value;
              if (kind === 'none') {
                runClip(() => patchClipTransition(clip, null), '去掉入口转场');
                return;
              }
              if (kind !== 'crossfade' && kind !== 'dip' && kind !== 'morph' && kind !== 'reveal') return;
              const dur = clip.transitionIn?.dur ?? roundT(Math.min(clip.duration, 0.5));
              runClip(() => patchClipTransition(clip, { kind, dur }), `入口转场：${TRANSITION_LABEL[kind]} ${dur}s`);
            }}
          >
            <option value="none">无（硬切）</option>
            <option value="crossfade">交叉叠化（crossfade）</option>
            <option value="dip">压暗过场（dip）</option>
            <option value="morph">平滑过渡（morph）</option>
            <option value="reveal">圆形揭示（reveal）</option>
          </select>
        </div>
        {clip.transitionIn === undefined ? null : (
          <div className="ci-line">
            <span className="ci-label">时长</span>
            <NumField
              value={clip.transitionIn.dur}
              step={0.1}
              min={MIN_DUR}
              max={clip.duration}
              disabled={isFirst}
              title="入口转场时长（秒）"
              onPreview={(next) => {
                const kind = clip.transitionIn?.kind;
                if (kind === undefined) return;
                previewClip(() => patchClipTransition(clip, { kind, dur: next }));
              }}
              onCancel={() => onClipPreview?.(null)}
              onCommit={(next) => {
                const kind = clip.transitionIn?.kind;
                if (kind === undefined) return true;
                return runClip(() => patchClipTransition(clip, { kind, dur: next }), `入口转场 ${next}s`);
              }}
            />
            <span className="ci-unit">s</span>
          </div>
        )}
        <p className="ci-note">
          转场挂在后一段的入口（clip.transitionIn）；主轴在两块之间的接缝槽上画 ⋈ 标记，主轴播放按成片跨段预览。
          {clip.transitionIn?.kind === 'morph' ? ' 平滑过渡：同 id 同类型的卡片 / 文字 / 同原型实例在后一段开头按基础变换（位置·旋转·缩放）与固有属性平滑过渡，其余实例交叉淡入淡出。' : ''}
          {clip.transitionIn?.kind === 'reveal' ? ' 圆形揭示：上一段画面留在底层，本段背景与实例从右上角扩张的圆里揭开；圆内同 id 同类型实例继续走平滑插值（适合白底太阳→黑底月亮这类主题切换）。' : ''}
        </p>
      </section>

      <section className="ci-sec" data-testid="clip-beat-section">
        <div className="ci-sec-title">
          节拍 <span className="ci-sec-sub">{beats.length > 0 ? `${beats.length} 个拍点` : '未设置'}</span>
        </div>
        <div className="ci-line">
          <span className="ci-label">BPM</span>
          <NumField
            value={bpm}
            step={1}
            min={BPM_MIN}
            max={BPM_MAX}
            testId="clip-beat-bpm"
            title="节拍网格速度（每分钟拍数）；改 BPM 不会自动重排已有拍点，需要时点「按 BPM 生成」"
            onPreview={(next) => previewProject(() => patchProjectBpm(project, next))}
            onCancel={() => onProjectPreview?.(null)}
            onCommit={(next) => runProject(() => patchProjectBpm(project, next))}
          />
          <span className="ci-unit">BPM · 间隔 {(60 / bpm).toFixed(2)}s</span>
        </div>
        <div className="clip-beat-actions">
          <button
            type="button"
            className="clip-btn"
            data-testid="clip-beat-add"
            disabled={filmTotal <= 0}
            title={`在当前播放头 ${beatAtPlayhead.toFixed(3)}s 添加一个拍点`}
            onClick={() => {
              if (runProject(() => patchProjectAddBeat(project, beatAtPlayhead, filmTotal))) {
                onSelectBeat?.(beatAtPlayhead);
              }
            }}
          >
            ＋ 在播放头加拍点
          </button>
          <button
            type="button"
            className="clip-btn"
            data-testid="clip-beat-generate"
            disabled={filmTotal <= 0}
            title={`按 ${bpm} BPM 从 0s 起等间隔生成整部片的拍点（覆盖现有拍点，可再手调）`}
            onClick={() => {
              if (runProject(() => patchProjectGenerateBeats(project, bpm, filmTotal))) onSelectBeat?.(null);
            }}
          >
            按 BPM 生成
          </button>
          <button
            type="button"
            className="clip-btn"
            data-testid="clip-beat-auto"
            title="按本段关键帧自动落拍并写进拍点表：只补本段还没有的拍点（距已有拍点 0.08s 内视为已有），不删除 / 不改动已有拍点和循环标记"
            onClick={() => {
              let added: number[];
              try {
                added = autoFillBeatTimesForClip(project, clip, clipIndex, clipStart);
              } catch (error) {
                if (!(error instanceof ProjectEditError)) throw error;
                setNotice({ where: 'project', text: error.message });
                return;
              }
              if (added.length === 0) {
                setNotice({
                  where: 'project',
                  text: '本段没有可补的自动拍点：本段没有带关键帧的运动，或关键帧落点都已有拍点。',
                });
                return;
              }
              if (runProject(() => patchProjectAutoFillClipBeats(project, clip, clipIndex, clipStart))) {
                setNotice({
                  where: 'project',
                  text: `已自动补拍 ${added.length} 个拍点：${added.map((at) => `${at.toFixed(2)}s`).join('、')}`,
                });
              }
            }}
          >
            自动补拍本段
          </button>
          <button
            type="button"
            className="clip-btn"
            data-testid="clip-beat-delete"
            disabled={!hasSelectedBeat}
            title="删除主轴时间轨刻度上选中的拍点（Delete / Backspace）"
            onClick={() => {
              if (selectedBeatAt === null) return;
              if (runProject(() => patchProjectRemoveBeat(project, selectedBeatAt))) onSelectBeat?.(null);
            }}
          >
            删选中
          </button>
          <button
            type="button"
            className="clip-btn"
            data-testid="clip-beat-clear"
            disabled={beats.length === 0}
            title="清空全部拍点（保留 BPM）"
            onClick={() => {
              if (runProject(() => patchProjectClearBeats(project))) onSelectBeat?.(null);
            }}
          >
            清空
          </button>
        </div>
        <div className="ci-line">
          <span className="ci-label">循环</span>
          <label
            className="ci-check"
            title="勾选后普通播放在这个拍点到同片段下一拍（没有则到片尾）之间循环；逐拍播放（Ctrl+Space）和 PPT 点击下一步可正常跳出，视频导出不受影响"
          >
            <input
              type="checkbox"
              data-testid="clip-beat-loop"
              disabled={!hasSelectedBeat}
              checked={selectedBeat?.loop === true}
              onChange={(event) => {
                if (!hasSelectedBeat || selectedBeatAt === null) return;
                const loop = event.target.checked;
                runProject(() => patchProjectSetBeatLoop(project, selectedBeatAt, loop));
              }}
            />
            选中拍点为循环拍点
          </label>
        </div>
        <p className="ci-note">
          播放头 {filmT.toFixed(2)}s / 全片 {filmTotal.toFixed(2)}s；拍点按整部片全局秒存 project.beats。主轴时间轨：
          刻度行上叠拍点，双击刻度空白加拍点、拖拍点改时间（吸附片段边界）；片段内轴：拖关键帧 / 块边缘 / 镜头帧 6px 内吸附拍点，选中后点「对齐拍点」。
          循环拍点（橙色带 ↻）：普通播放在它到同片段下一拍 / 片尾之间循环，逐拍播放（Ctrl+Space）正常跳出；PPT 播放器到循环拍点自动循环，点下一步 / 空格 / 点画面跳出。
          PPT 拍点只认这张拍点表（同一拍的关键帧合成一次点击，无状态变化不产生空拍），不再隐式按关键帧补拍；新 clip 或改完动画要点「自动补拍本段」把落拍写进表里。
        </p>
      </section>

      <section className="ci-sec">
        <div className="ci-sec-title">工程输出</div>
        <div className="ci-line">
          <span className="ci-label">画幅</span>
          <NumField
            value={project.output.w}
            step={10}
            min={1}
            title="宽（像素）"
            onPreview={(next) => previewProject(() => patchProjectOutput(project, next, project.output.h))}
            onCancel={() => onProjectPreview?.(null)}
            onCommit={(next) => runProject(() => patchProjectOutput(project, next, project.output.h))}
          />
          <span className="ci-unit">×</span>
          <NumField
            value={project.output.h}
            step={10}
            min={1}
            title="高（像素）"
            onPreview={(next) => previewProject(() => patchProjectOutput(project, project.output.w, next))}
            onCancel={() => onProjectPreview?.(null)}
            onCommit={(next) => runProject(() => patchProjectOutput(project, project.output.w, next))}
          />
          <span className="ci-unit">px</span>
        </div>
        <div className="ci-line">
          <span className="ci-label">fps</span>
          <NumField
            value={fps}
            step={1}
            min={1}
            max={240}
            title="输出帧率（帧/秒）"
            onPreview={(next) => previewProject(() => patchProjectFps(project, next))}
            onCancel={() => onProjectPreview?.(null)}
            onCommit={(next) => runProject(() => patchProjectFps(project, next))}
          />
          <span className="ci-unit">帧/秒</span>
        </div>
        <p className="ci-note">画幅与 fps 存在 project.json（整部片一份）；画幅改了画布立刻按新比例重新适配。</p>
        {receipt === '' ? null : <p className="ci-note">{receipt}</p>}
        {notice?.where === 'project' ? (
          <p className="ci-note ci-warn" role="alert">
            {notice.text}
          </p>
        ) : null}
        <ExportHtmlBox onExport={onExportHtml} />
      </section>
    </aside>
  );
}
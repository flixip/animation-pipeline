// 实例属性面板：存在的两端（出生 / 时长 / 渐变）+ 播放头这一刻的姿态 + 关键帧清单与选中帧详情。
//
// 一条口径：**改姿态本身不自动打关键帧**。
//   - 播放头这一局部时刻已经有关键帧 → 改数值 / 拖画布 = 直接改这一帧；
//   - 还没有关键帧 → 改动只是未落帧的预览姿态，点「在播放头打关键帧」才把它写进 clip；
//   - 换播放头 / 换实例 / 换片段会丢掉未落帧的预览。
// 播放头不在这个实例的存在区间里时，姿态一格都不给改（灰掉并说明原因），
// 免得"改了没反应"或"改到了别的时刻"。
//
// 选中一个关键帧（时间轴上的 ♦ 或下面的时间胶囊）→ 高亮它 + 显示这一帧实际写了哪些通道的值，
// 并可改它到下一帧的 ease（linear / inOut / hold）。
//
// 报错就近显示：哪一区改坏了（被 core-edit 拒绝）就在那一区下面出原因，不藏到面板最底下。
import { useEffect, useRef, useState } from 'react';
import type { ClipCore, ClipInstance, CoreCard, CoreEase, CoreText, CoreTransform } from '../../contract/schema/clip-core.ts';
import { instanceKindOf, instanceLabelOf } from '../../contract/schema/instance-kind.ts';
import type { Prototype } from '../../contract/schema/prototype.ts';
import type { Material } from '../../contract/types.ts';
import { evaluateCoreInstance } from '../../runtime/core-eval.ts';
import { cardFillOpacity } from '../../runtime/core-card.ts';
import { cardColorHexOf, ikStatusOf, inspectorKeyDetailOf, poseModeLabelOf } from './clip-inspector-state.ts';
import {
  CoreEditError,
  MIN_DUR,
  patchCoreCard,
  patchCoreExistence,
  patchCoreFade,
  patchCorePlacement,
  patchCorePose,
  patchCoreText,
  removeCorePoseKey,
  setCoreKeyEase,
  writeCorePoseKey,
} from '../app/core-edit.ts';
import { materialIssueOf, removeInstance } from './clip-ops.ts';
import {
  hasKeyframeAt,
  pendingAt,
  pendingBaseEdit,
  pendingBoneEdit,
  pendingBonesEdit,
  pinPoseKey,
} from './clip-pose.ts';
import type { PendingPose } from './clip-pose.ts';
import { clamp } from './clip-scale.ts';
import { roundT } from './clip-ops.ts';
import { NumField } from './NumField.tsx';
import { ProcSection } from './ProcSection.tsx';
import type { ClipToastKind } from './ClipToast.tsx';
import { CardOpacityField, TextContentField } from './InspectorFields.tsx';
export interface ClipInspectorProps {
  readonly clip: ClipCore;
  readonly instance: ClipInstance | null;
  readonly prototype: Prototype | undefined;
  /** 画幅中心（原点左上时的 (w/2, h/2)），面板说明用。 */
  readonly frameCenter: { readonly x: number; readonly y: number };
  readonly t: number;
  readonly onSeek: (t: number) => void;
  readonly onCommit: (next: ClipCore, note: string) => void;
  /** 右栏数值输入实时预览（不落盘）：传下一份 clip，`null` 撤掉预览。 */
  readonly onPreview?: (next: ClipCore | null) => void;
  /** 选中的关键帧（相对出生的局部秒）；null = 没选中任何一帧。 */
  readonly selectedKey: number | null;
  readonly onSelectKey: (t: number | null) => void;
  /** 播放头这一刻的未落帧预览姿态（没有关键帧时由拖拽 / 改数值产生）。 */
  readonly pending: PendingPose | null;
  readonly onPending: (next: PendingPose | null) => void;
  /** 自动落帧（时间轴栏复选框）：勾选后改数值直接在当前时刻写关键帧，不再只留未落帧预览。 */
  readonly autoKey: boolean;
  /** 自动 IK（骨姿态区复选框）：画布拖骨链末端自动沿单链解算；默认开。 */
  readonly autoIk: boolean;
  readonly onToggleAutoIk: (next: boolean) => void;
  /** 当前选中的骨（与画布琥珀高亮联动）；点右栏骨行也能选中。 */
  readonly selectedBone?: string | null;
  readonly onSelectBone?: (bone: string | null) => void;
  /** 程序化素材加载好的运行时 Material（engine:'code'）；普通 fig 素材不传。 */
  readonly material?: Material | null;
  /** 程序化素材加载失败的原因（code.js 源码门禁 / 导出校验 / 取文件失败）。 */
  readonly materialError?: string | null;
  /** 工程帧率：程序化动作烘焙按它采样关键帧。 */
  readonly fps?: number;
  /** 收起右栏（按钮放在面板顶部）。 */
  readonly onCollapse?: () => void;
  /** 显式动作：在播放头给镜头打一帧聚焦到这个块。 */
  readonly onFocusCamera?: () => void;
  /** 操作失败 / 锁帧提示走右下 toast。 */
  readonly onNotify?: (message: string, kind?: ClipToastKind) => void;
}

type NoticeWhere = 'existence' | 'text' | 'card' | 'spec' | 'pose' | 'keys';
interface Notice {
  readonly where: NoticeWhere;
  readonly text: string;
}

const EASE_LABEL: Record<CoreEase, string> = { linear: '线性', inOut: '缓入缓出', hold: '保持（定格）' };

function Help({ text }: { readonly text: string }) {
  return (
    <span className="ci-help" title={text} aria-label={text}>
      ?
    </span>
  );
}

export function ClipInspector({
  clip,
  instance,
  prototype,
  frameCenter,
  t,
  onSeek,
  onCommit,
  onPreview,
  selectedKey,
  onSelectKey,
  pending,
  onPending,
  autoKey,
  autoIk,
  onToggleAutoIk,
  selectedBone = null,
  onSelectBone,
  material = null,
  materialError = null,
  fps = 30,
  onCollapse,
  onFocusCamera,
  onNotify,
}: ClipInspectorProps) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const targetId = instance?.id ?? '';
  /** 聚焦数值格时记下的未落帧预览：Esc 回滚用。 */
  const pendingBaseline = useRef<PendingPose | null>(pending);
  // 换选另一个实例时，上一个实例的报错不该挂在新实例脸上。
  useEffect(() => {
    setNotice(null);
  }, [targetId]);
  // 外部提交 / 换选中把未落帧预览清空后，Esc 基线也跟着回到空，别在下次撤销时复活旧预览。
  useEffect(() => {
    if (pending === null) pendingBaseline.current = null;
  }, [pending]);

  const captureBaseline = (): void => {
    pendingBaseline.current = pending;
  };

  /** Esc / 预览被拒：撤掉覆盖层预览，并把未落帧姿态恢复到聚焦前的基线。 */
  const cancelTransient = (): void => {
    onPreview?.(null);
    onPending(pendingBaseline.current);
  };

  /** 跑一次纯编辑；成功 true（并清报错），被 core-edit 拒绝 false（就地报原因）。 */
  const run = (where: NoticeWhere, make: () => ClipCore, note: string): boolean => {
    try {
      const next = make();
      setNotice(null);
      onCommit(next, note);
      return true;
    } catch (error) {
      if (!(error instanceof CoreEditError)) throw error;
      onPreview?.(null);
      setNotice({ where, text: error.message });
      return false;
    }
  };

  /** 输入中的实时预览：合法的中间态交给上层只改内存；不合法就保持上一份合法预览。 */
  const previewNext = (make: () => ClipCore): void => {
    if (onPreview === undefined) return;
    try {
      onPreview(make());
    } catch (error) {
      if (!(error instanceof CoreEditError)) throw error;
    }
  };

  if (instance === null) {
    return (
      <aside className="clip-side" data-testid="clip-inspector" data-empty="1">
        <div className="clip-side-head">
          <span>实例属性</span>
          {onCollapse === undefined ? null : (
            <button type="button" className="clip-fold-btn clip-side-fold" title="收起右栏" onClick={onCollapse}>
              ›
            </button>
          )}
        </div>
        <p className="clip-side-empty">选中一个实例（画布上点它，或点时间轴上的存在块）</p>
      </aside>
    );
  }

  const { at, dur, enter, exit } = instance.existence;
  const inside = t >= at - 1e-9 && t <= at + dur + 1e-9;
  const localT = roundT(clamp(t - at, 0, dur));
  const state = evaluateCoreInstance(instance, t);
  const pendingHere = pendingAt(pending, instance.id, localT);
  const base: CoreTransform = pendingHere?.base ?? state?.base ?? instance.placement;
  const evaluatedBase: CoreTransform = state?.base ?? instance.placement;
  const hasKey = hasKeyframeAt(instance, localT);
  const boneValue = (boneId: string): number => pendingHere?.bones[boneId] ?? state?.pose[boneId] ?? 0;
  // 选中的这一帧必须真的存在（拖动 / 删除 / 重读之后旧时刻可能已经不在）。
  const { keys, keySel, keyAt, keyIsLast, keyChannels, keyEaseValue } = inspectorKeyDetailOf(instance, selectedKey);
  const staticPose = keys.length === 0 && pendingHere === null;
  const materialIssue = materialIssueOf(instance, prototype);
  const bones = prototype !== undefined && prototype.engine === 'fig' ? prototype.bones : [];
  const ikConfigured = prototype !== undefined && prototype.engine === 'fig' ? prototype.ik : undefined;
  const ikStatus = ikStatusOf(ikConfigured, autoIk);

  const noticeAt = (where: NoticeWhere) =>
    notice?.where === where ? (
      <p className="ci-note ci-warn" role="alert">
        {notice.text}
      </p>
    ) : null;

  // 改一个基础变换通道：
  //   - 勾了自动落帧 → 不管有没有关键帧，直接在当前时刻写一帧完整的基础变换；
  //   - 实例还没有任何关键帧 → 直接改静态 placement（自由变换，不造帧）；
  //   - 这一帧已有键帧 → 直接改这一帧；
  //   - 有关键帧但这一帧没有 → 只改未落帧预览。
  // 输入过程中走覆盖层 clip / pending 预览：只改内存不写盘，Esc 直接丢掉。
  // 需要留 pending 的分支（有关键帧但这一刻没帧）改 pending 预览，Esc 恢复到聚焦前的基线。
  const previewPoseBase = (channel: keyof CoreTransform, value: number): void => {
    if (!Number.isFinite(value) || (channel === 'scale' && !(value > 0))) return;
    if (autoKey) {
      previewNext(() => writeCorePoseKey(clip, instance.id, localT, { base: { ...base, [channel]: value } }));
      return;
    }
    if (staticPose) {
      previewNext(() => patchCorePlacement(clip, instance.id, { [channel]: value }));
      return;
    }
    if (hasKey) {
      previewNext(() => writeCorePoseKey(clip, instance.id, localT, { base: { [channel]: value } }));
      return;
    }
    setNotice(null);
    onPending(pendingBaseEdit(pending, instance, localT, { [channel]: value }, evaluatedBase));
    onSelectKey(null);
  };

  const poseBase = (channel: keyof CoreTransform, value: number): boolean | 'preview' => {
    if (!Number.isFinite(value) || (channel === 'scale' && !(value > 0))) {
      setNotice({ where: 'pose', text: channel === 'scale' ? 'scale 必须大于 0' : `${channel} 必须是有限数` });
      return false;
    }
    if (autoKey) {
      const ok = run(
        'pose',
        () => writeCorePoseKey(clip, instance.id, localT, { base: { ...base, [channel]: value } }),
        `在 ${localT}s 自动落帧（${channel}）`,
      );
      if (ok) {
        onPending(null);
        onSelectKey(localT);
      }
      return ok;
    }
    if (staticPose) {
      return run('pose', () => patchCorePlacement(clip, instance.id, { [channel]: value }), `改 ${instance.id} 基础姿态（${channel}）`);
    }
    if (hasKey) {
      const ok = run(
        'pose',
        () => writeCorePoseKey(clip, instance.id, localT, { base: { [channel]: value } }),
        `在 ${localT}s 改关键帧（${channel}）`,
      );
      if (ok) onSelectKey(localT);
      return ok;
    }
    setNotice(null);
    // 未落帧预览不是真写盘：不推进 Esc 基线，Esc 时回到聚焦前的 pending（没有就清掉）。
    onPending(pendingBaseEdit(pending, instance, localT, { [channel]: value }, evaluatedBase));
    onSelectKey(null);
    return 'preview';
  };

  const previewPoseBone = (boneId: string, value: number): void => {
    if (!Number.isFinite(value)) return;
    if (autoKey) {
      previewNext(() => writeCorePoseKey(clip, instance.id, localT, { bones: { [boneId]: value } }));
      return;
    }
    if (staticPose) {
      previewNext(() => patchCorePose(clip, instance.id, { [boneId]: value }));
      return;
    }
    if (hasKey) {
      previewNext(() => writeCorePoseKey(clip, instance.id, localT, { bones: { [boneId]: value } }));
      return;
    }
    setNotice(null);
    onPending(pendingBoneEdit(pending, instance, localT, boneId, value, evaluatedBase));
    onSelectKey(null);
  };

  const poseBone = (boneId: string, value: number): boolean | 'preview' => {
    if (!Number.isFinite(value)) {
      setNotice({ where: 'pose', text: `${boneId} 必须是有限数` });
      return false;
    }
    if (autoKey) {
      const ok = run(
        'pose',
        () => writeCorePoseKey(clip, instance.id, localT, { bones: { [boneId]: value } }),
        `在 ${localT}s 自动落帧（${boneId} ${value}°）`,
      );
      if (ok) {
        onPending(null);
        onSelectKey(localT);
      }
      return ok;
    }
    if (staticPose) {
      // 实例还没有关键帧：骨角度直接改静态骨姿态，不造关键帧。
      return run('pose', () => patchCorePose(clip, instance.id, { [boneId]: value }), `改 ${instance.id} 骨姿态 ${boneId} ${value}°`);
    }
    if (hasKey) {
      const ok = run(
        'pose',
        () => writeCorePoseKey(clip, instance.id, localT, { bones: { [boneId]: value } }),
        `在 ${localT}s 改关键帧（${boneId} ${value}°）`,
      );
      if (ok) onSelectKey(localT);
      return ok;
    }
    setNotice(null);
    // 同上：未落帧预览不推进 Esc 基线。
    onPending(pendingBoneEdit(pending, instance, localT, boneId, value, evaluatedBase));
    onSelectKey(null);
    return 'preview';
  };

  const resetBones = (): void => {
    const zeros: Record<string, number> = {};
    for (const bone of bones) zeros[bone.id] = 0;
    const label = `复位骨姿态（${bones.length} 根）`;
    if (autoKey) {
      const ok = run(
        'pose',
        () => writeCorePoseKey(clip, instance.id, localT, { bones: zeros }),
        `在 ${localT}s 自动落帧（${label}）`,
      );
      if (ok) {
        onPending(null);
        onSelectKey(localT);
      }
      return;
    }
    if (staticPose) {
      run('pose', () => patchCorePose(clip, instance.id, zeros), `复位 ${instance.id} 骨姿态`);
      return;
    }
    if (hasKey) {
      const ok = run(
        'pose',
        () => writeCorePoseKey(clip, instance.id, localT, { bones: zeros }),
        `在 ${localT}s 改关键帧（${label}）`,
      );
      if (ok) onSelectKey(localT);
      return;
    }
    setNotice(null);
    onPending(pendingBonesEdit(pending, instance, localT, zeros, evaluatedBase));
    onSelectKey(null);
  };

  const pinPose = (): void => {
    const ok = run('pose', () => pinPoseKey(clip, instance, prototype, localT, pending).clip, `在 ${localT}s 打关键帧`);
    if (ok) {
      onPending(null);
      onSelectKey(localT);
    }
  };

  /** 点一个关键帧（胶囊）：选中它并把播放头放到这一刻，姿态那几格就变成这一刻的值。 */
  const pickKey = (key: number): void => {
    onSeek(roundT(at + key));
    onSelectKey(key);
  };

  const modeLabel = poseModeLabelOf(autoKey, staticPose, hasKey);
  const text = instance.text;
  const subtitle = text !== undefined && text.subtitle === true;
  const card = instance.card;
  const cardOpacity = card === undefined ? 1 : cardFillOpacity(card);
  const cardColorHex = cardColorHexOf(card);
  const cardFillHex = cardColorHex.fill;
  const patchText = (patch: Partial<CoreText>): boolean =>
    run('text', () => patchCoreText(clip, instance.id, patch), `改文字框 ${Object.keys(patch).join('/')}`);
  const previewText = (patch: Partial<CoreText>): void => {
    previewNext(() => patchCoreText(clip, instance.id, patch));
  };
  const patchCard = (patch: Partial<CoreCard>): boolean =>
    run('card', () => patchCoreCard(clip, instance.id, patch), `改卡片 ${Object.keys(patch).join('/')}`);
  const previewCard = (patch: Partial<CoreCard>): void => {
    previewNext(() => patchCoreCard(clip, instance.id, patch));
  };
  const procMaterial = prototype !== undefined && prototype.engine === 'code' ? material : null;

  return (
    <aside className="clip-side" data-testid="clip-inspector">
      <div className="clip-side-head">
        <span className="clip-side-id" title={instance.id}>
          {instance.id}
        </span>
        <span className="clip-side-kind">
          {instanceKindOf(instance) === 'text' ? '文字框' : instanceLabelOf(instance)}
        </span>
        {onCollapse === undefined ? null : (
          <button type="button" className="clip-fold-btn clip-side-fold" title="收起右栏" onClick={onCollapse}>
            ›
          </button>
        )}
      </div>

      {materialIssue === null ? null : (
        <div
          className={`ci-material-warn ci-material-warn-${materialIssue.kind}`}
          role="alert"
          data-testid="ci-material-issue"
          data-kind={materialIssue.kind}
        >
          <strong>{materialIssue.label}</strong>
          <span>{materialIssue.detail}</span>
        </div>
      )}

      <section className="ci-sec">
        <div className="ci-sec-title">
          存在
          <Help text="渐入 / 渐出只改透明度（0 → 1 / 1 → 0），不动姿态；填 0 = 这一端不要过渡；两段加起来不能超过存在时长。" />
        </div>
        <div className="ci-row">
          <span className="ci-label">起点</span>
          <NumField
            value={at}
            step={0.1}
            min={0}
            max={Math.max(0, roundT(clip.duration - dur))}
            onPreview={(next) => previewNext(() => patchCoreExistence(clip, instance.id, { at: next }))}
            onCancel={cancelTransient}
            onBaseline={captureBaseline}
            onCommit={(next) => run('existence', () => patchCoreExistence(clip, instance.id, { at: next }), `存在起点 ${next}s`)}
          />
          <span className="ci-unit">s</span>
          <span className="ci-label">时长</span>
          <NumField
            value={dur}
            step={0.1}
            min={MIN_DUR}
            max={Math.max(MIN_DUR, roundT(clip.duration - at))}
            onPreview={(next) => previewNext(() => patchCoreExistence(clip, instance.id, { dur: next }))}
            onCancel={cancelTransient}
            onBaseline={captureBaseline}
            onCommit={(next) => run('existence', () => patchCoreExistence(clip, instance.id, { dur: next }), `存在时长 ${next}s`)}
          />
          <span className="ci-unit">s</span>
        </div>
        <div className="ci-row">
          <span className="ci-label">渐入</span>
          <NumField
            value={enter?.dur ?? 0}
            step={0.1}
            min={0}
            max={dur}
            onPreview={(next) => previewNext(() => patchCoreFade(clip, instance.id, 'enter', next > 0 ? next : null))}
            onCancel={cancelTransient}
            onBaseline={captureBaseline}
            onCommit={(next) =>
              run(
                'existence',
                () => patchCoreFade(clip, instance.id, 'enter', next > 0 ? next : null),
                next > 0 ? `渐入 ${next}s` : '去掉渐入',
              )
            }
          />
          <span className="ci-unit">s</span>
          <span className="ci-label">渐出</span>
          <NumField
            value={exit?.dur ?? 0}
            step={0.1}
            min={0}
            max={dur}
            onPreview={(next) => previewNext(() => patchCoreFade(clip, instance.id, 'exit', next > 0 ? next : null))}
            onCancel={cancelTransient}
            onBaseline={captureBaseline}
            onCommit={(next) =>
              run(
                'existence',
                () => patchCoreFade(clip, instance.id, 'exit', next > 0 ? next : null),
                next > 0 ? `渐出 ${next}s` : '去掉渐出',
              )
            }
          />
          <span className="ci-unit">s</span>
        </div>
        {noticeAt('existence')}
        <div className="ci-actions">
          <button
            type="button"
            className="ci-btn ci-danger"
            title="删掉这个实例（Delete / Backspace）"
            onClick={() => onCommit(removeInstance(clip, instance.id), `删实例 ${instance.id}`)}
          >
            删掉这个实例
          </button>
        </div>
      </section>

      {text === undefined ? null : (
        <section className="ci-sec" data-testid="ci-text">
          <div className="ci-sec-title">
            文字
            <Help text="宽度限制换行；高度只是下限，文字多了会自动把框撑高，永远包住全部文字、不裁剪。字号是排版量，不会因为框变大变小而改变。框高留给以后加背景 / 框线。字幕：勾选后作为字幕固定在输出画幅底部安全区（水平居中、底边距 7% 画幅高），不跟镜头平移/缩放，忽略位置/旋转/缩放/关键帧；视频导出保留，PPT 导出（画面/缩略图/拍点）自动剔除。" />
          </div>
          <TextContentField value={text.content} formula={text.formula === true} onCommit={(content) => patchText({ content })} />
          <div className="ci-grid">
            <span className="ci-label">字体</span>
            <select
              value={text.fontFamily ?? 'sans'}
              data-testid="ci-text-font"
              title="文字框字体预设；公式变量的数学字体不受它影响"
              onChange={(event) => {
                const value = event.target.value;
                if (value === 'sans' || value === 'serif' || value === 'kai' || value === 'mono' || value === 'latin') {
                  patchText({ fontFamily: value });
                }
              }}
            >
              <option value="sans">无衬线（黑体）</option>
              <option value="serif">衬线（宋体）</option>
              <option value="kai">楷体</option>
              <option value="mono">等宽</option>
              <option value="latin">英文衬线</option>
            </select>
            <span className="ci-label">字号</span>
            <NumField
              value={text.fontSize}
              step={2}
              min={4}
              max={2000}
              onPreview={(fontSize) => previewText({ fontSize })}
              onCancel={cancelTransient}
              onBaseline={captureBaseline}
              onCommit={(fontSize) => patchText({ fontSize })}
            />
            <span className="ci-label">公式</span>
            <label className="ci-check" title="把内容当作 LaTeX 子集公式排版：支持分数、上下标、根号、求和/min/max 极限与常用希腊字母/运算符">
              <input
                type="checkbox"
                data-testid="ci-text-formula"
                checked={text.formula === true}
                onChange={(event) => patchText({ formula: event.target.checked })}
              />
              LaTeX 公式
            </label>
            <span className="ci-label">字幕</span>
            <label className="ci-check" title="固定在输出画幅底部，不跟镜头移动；视频保留，PPT 剔除（详见「文字」旁的 ? 帮助）">
              <input
                type="checkbox"
                data-testid="ci-text-subtitle"
                checked={subtitle}
                onChange={(event) => patchText({ subtitle: event.target.checked })}
              />
              字幕
            </label>
            <span className="ci-label">颜色</span>
            <input
              type="color"
              value={text.color}
              title="文字颜色"
              onChange={(event) => patchText({ color: event.target.value })}
            />
            <span className="ci-label">字重</span>
            <select value={text.weight} onChange={(event) => patchText({ weight: event.target.value === 'bold' ? 'bold' : 'normal' })}>
              <option value="normal">常规</option>
              <option value="bold">粗体</option>
            </select>
            <span className="ci-label">行高</span>
            <NumField
              value={text.lineHeight}
              step={0.05}
              min={0.5}
              max={4}
              onPreview={(lineHeight) => previewText({ lineHeight })}
              onCancel={cancelTransient}
              onBaseline={captureBaseline}
              onCommit={(lineHeight) => patchText({ lineHeight })}
            />
            <span className="ci-label">横排</span>
            <select
              value={text.align}
              title="文字在框内的水平对齐"
              onChange={(event) => {
                const value = event.target.value;
                if (value === 'left' || value === 'center' || value === 'right') patchText({ align: value });
              }}
            >
              <option value="left">左</option>
              <option value="center">中</option>
              <option value="right">右</option>
            </select>
            <span className="ci-label">竖排</span>
            <select
              value={text.vertical}
              title="内容少于框高时，文字在框内的垂直位置"
              onChange={(event) => {
                const value = event.target.value;
                if (value === 'top' || value === 'middle' || value === 'bottom') patchText({ vertical: value });
              }}
            >
              <option value="top">上</option>
              <option value="middle">中</option>
              <option value="bottom">下</option>
            </select>
            <span className="ci-label">框宽</span>
            <NumField
              value={text.width}
              step={10}
              min={10}
              max={20000}
              title="宽度限制换行；改宽度不会改字号"
              onPreview={(width) => previewText({ width })}
              onCancel={cancelTransient}
              onBaseline={captureBaseline}
              onCommit={(width) => patchText({ width })}
            />
            <span className="ci-label">框高</span>
            <NumField
              value={text.minHeight}
              step={10}
              min={0}
              max={20000}
              title="高度只是下限；文字多时框会自动长高包住内容，不裁剪"
              onPreview={(minHeight) => previewText({ minHeight })}
              onCancel={cancelTransient}
              onBaseline={captureBaseline}
              onCommit={(minHeight) => patchText({ minHeight })}
            />
          </div>
          {noticeAt('text')}
        </section>
      )}

      {card === undefined ? null : (
        <section className="ci-sec" data-testid="ci-card">
          <div className="ci-sec-title">
            卡片
            <Help text="剪辑区固有卡片载体：宽高独立（xy 自由拉伸，画布四角也能拖）、圆角、填充色与描边；填充透明度连续可调（0% 实心，100% 只留边线），配虚线边线可当重点标识框，跨段同 id 移动就能把重点从一处转到另一处。平移 / 旋转 / 等比缩放仍走姿态。" />
          </div>
          <div className="ci-grid">
            <span className="ci-label">宽</span>
            <NumField
              value={card.width}
              step={10}
              min={4}
              max={20000}
              onPreview={(width) => previewCard({ width })}
              onCancel={cancelTransient}
              onBaseline={captureBaseline}
              onCommit={(width) => patchCard({ width })}
            />
            <span className="ci-label">高</span>
            <NumField
              value={card.height}
              step={10}
              min={4}
              max={20000}
              onPreview={(height) => previewCard({ height })}
              onCancel={cancelTransient}
              onBaseline={captureBaseline}
              onCommit={(height) => patchCard({ height })}
            />
            <span className="ci-label">圆角</span>
            <NumField
              value={card.radius}
              step={2}
              min={0}
              max={10000}
              onPreview={(radius) => previewCard({ radius })}
              onCancel={cancelTransient}
              onBaseline={captureBaseline}
              onCommit={(radius) => patchCard({ radius })}
            />
            <span className="ci-label">描边</span>
            <NumField
              value={card.borderWidth}
              step={0.5}
              min={0}
              max={2000}
              title="描边宽度；0 = 不要描边"
              onPreview={(borderWidth) => previewCard({ borderWidth })}
              onCancel={cancelTransient}
              onBaseline={captureBaseline}
              onCommit={(borderWidth) => patchCard({ borderWidth })}
            />
            <span className="ci-label">填充</span>
            <input
              type="color"
              value={cardFillHex}
              title="卡片填充色（透明度用下一行滑块调）"
              data-testid="ci-card-fill"
              onChange={(event) => patchCard({ fill: event.target.value })}
            />
            <span className="ci-label">边色</span>
            <input
              type="color"
              value={cardColorHex.border}
              title="卡片描边颜色"
              data-testid="ci-card-border-color"
              onChange={(event) => patchCard({ borderColor: event.target.value })}
            />
            <span className="ci-label">透明度</span>
            <CardOpacityField
              opacity={cardOpacity}
              onPreview={(next) => previewCard({ fillOpacity: next })}
              onCommit={(next) => patchCard({ fillOpacity: next })}
            />
            <span className="ci-label">边线</span>
            <select
              className="ci-grid-span"
              value={card.borderStyle ?? 'solid'}
              title="卡片描边线型：实线 / 虚线；虚线配透明填充可做重点标识框"
              data-testid="ci-card-border-style"
              onChange={(event) =>
                patchCard({ borderStyle: event.target.value === 'dashed' ? 'dashed' : 'solid' })
              }
            >
              <option value="solid">实线</option>
              <option value="dashed">虚线</option>
            </select>
          </div>
          {noticeAt('card')}
        </section>
      )}

      {prototype !== undefined && prototype.engine === 'code' ? (
        <ProcSection
          clip={clip}
          instance={instance}
          protoKind={prototype.kind}
          material={procMaterial}
          materialError={materialError}
          localT={localT}
          inside={inside}
          fps={fps}
          onPreview={(next) => onPreview?.(next)}
          onCommit={(next, note) => { setNotice(null); onCommit(next, note); }}
          onNotify={onNotify}
          onCancel={cancelTransient}
          onBaseline={captureBaseline}
        />
      ) : null}

      {subtitle ? null : (
      <>
      <section className="ci-sec" data-testid="ci-pose">
        <div className="ci-sec-title">
          姿态
          <Help
            text={`x / y = 包围盒中心在画幅里的位置（原点左上，居中 = ${frameCenter.x} / ${frameCenter.y}）；旋转、缩放都绕中心。改数值 / 拖画布：没有关键帧时直接改静态姿态；已有关键帧时改这一帧；两帧之间只做未落帧预览，点按钮才记录。勾选时间轴栏「自动落帧」后，当前时刻没帧时改数值 / 拖画布会直接自动写一帧。`}
          />
          <span className="ci-sec-sub">播放头 {localT.toFixed(2)}s（相对出生）</span>
        </div>
        {inside ? (
          <>
            <div className="ci-grid">
              <span className="ci-label">x</span>
              <NumField
                value={base.x}
                step={1}
                onPreview={(next) => previewPoseBase('x', next)}
                onCancel={cancelTransient}
                onBaseline={captureBaseline}
                onCommit={(next) => poseBase('x', next)}
              />
              <span className="ci-label">y</span>
              <NumField
                value={base.y}
                step={1}
                onPreview={(next) => previewPoseBase('y', next)}
                onCancel={cancelTransient}
                onBaseline={captureBaseline}
                onCommit={(next) => poseBase('y', next)}
              />
              <span className="ci-label">旋转</span>
              <NumField
                value={base.rot}
                step={1}
                onPreview={(next) => previewPoseBase('rot', next)}
                onCancel={cancelTransient}
                onBaseline={captureBaseline}
                onCommit={(next) => poseBase('rot', next)}
              />
              <span className="ci-label">缩放</span>
              <NumField
                value={base.scale}
                step={0.1}
                min={0.01}
                onPreview={(next) => previewPoseBase('scale', next)}
                onCancel={cancelTransient}
                onBaseline={captureBaseline}
                onCommit={(next) => poseBase('scale', next)}
              />
            </div>
            <div className="ci-actions">
              <button
                type="button"
                className={pendingHere === null ? 'ci-btn' : 'ci-btn ci-btn-pending'}
                data-testid="ci-pin-key"
                onClick={pinPose}
              >
                在播放头打关键帧
              </button>
              {onFocusCamera === undefined ? null : (
                <button
                  type="button"
                  className="ci-btn"
                  data-testid="ci-focus-camera"
                  title="显式给镜头打一帧：把镜头聚焦到这个块（占画幅约 68%），切到镜头面板"
                  onClick={onFocusCamera}
                >
                  镜头聚焦此块
                </button>
              )}
              <span className="ci-note" data-testid="ci-pose-mode">
                {modeLabel}
              </span>
            </div>
            {pendingHere === null ? null : (
              <p className="ci-note ci-warn" data-testid="ci-pending-hint">
                ● 未打关键帧：当前姿态只是预览，换播放头或换选中会丢掉——点「在播放头打关键帧」记录。
              </p>
            )}
          </>
        ) : (
          <p className="ci-note ci-warn">
            播放头 {t.toFixed(2)}s 不在这个实例的存在区间 [{at.toFixed(2)}, {(at + dur).toFixed(2)}] 里，姿态不能改。
          </p>
        )}
        {noticeAt('pose')}
      </section>

      <section className="ci-sec">
        <div className="ci-sec-title">
          关键帧
          <Help text="点时间胶囊或时间轴上的 ♦ 选中某帧，看这一帧写了什么并改它到下一帧的过渡；拖 ♦ 改中间过渡时间；最后一帧后面没有过渡段。" />
          <span className="ci-sec-sub">{keys.length} 个</span>
        </div>
        {keys.length === 0 ? (
          <p className="ci-note">
            {autoKey ? '还没有关键帧；已勾选自动落帧，改数值 / 拖画布会直接记下第一帧。' : '还没有关键帧，点「◆ 打关键帧」记下第一帧。'}
          </p>
        ) : (
          <ul className="ci-keys">
            {keys.map((key) => (
              <li key={key} className={keyAt(key) ? 'on' : ''}>
                <button type="button" className="ci-key-time" onClick={() => pickKey(key)}>
                  {key.toFixed(2)}s
                </button>
                <button
                  type="button"
                  className="ci-key-del"
                  title="删掉这一刻的关键帧（Delete / Backspace）"
                  onClick={() => {
                    const ok = run('keys', () => removeCorePoseKey(clip, instance.id, key), `删关键帧 ${key}s`);
                    if (ok && keyAt(key)) onSelectKey(null);
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        {keySel === null ? null : (
          <div className="ci-key-detail" data-testid="ci-key-detail">
            <div className="ci-key-head">
              <span className="ci-key-at">{keySel.toFixed(2)}s</span>
              <span className="ci-sec-sub">选中的关键帧（相对出生）</span>
            </div>
            <div className="ci-kv">
              {keyChannels.map((channel) => (
                <span key={`${channel.group}:${channel.label}`} className="ci-kv-item">
                  <span className="ci-kv-k">
                    {channel.group === 'bone' ? `骨 ${channel.label}` : channel.label}
                  </span>
                  <span className="ci-kv-v">
                    {roundT(channel.v)}
                    {channel.group === 'bone' || channel.label === 'rot' ? '°' : ''}
                  </span>
                </span>
              ))}
            </div>
            <label className="ci-line" title={keyIsLast ? '这是最后一个关键帧，后面没有过渡段' : '这一帧到下一帧之间怎么走'}>
              <span className="ci-label">过渡</span>
              <select
                value={keyEaseValue}
                disabled={keyIsLast}
                title={keyIsLast ? '这是最后一个关键帧，后面没有过渡段' : '这一帧到下一帧之间怎么走'}
                onChange={(event) => {
                  const ease = event.target.value;
                  if (ease !== 'linear' && ease !== 'inOut' && ease !== 'hold') return;
                  run(
                    'keys',
                    () => setCoreKeyEase(clip, instance.id, keySel, ease),
                    `关键帧 ${keySel}s 过渡 → ${EASE_LABEL[ease]}`,
                  );
                }}
              >
                {keyEaseValue === 'mixed' ? (
                  <option value="mixed" disabled>
                    混合
                  </option>
                ) : null}
                <option value="linear">线性</option>
                <option value="inOut">缓入缓出</option>
                <option value="hold">保持（定格）</option>
              </select>
            </label>
          </div>
        )}
        {noticeAt('keys')}
      </section>

      {bones.length > 0 ? (
        <details className="ci-sec ci-bones">
          <summary className="ci-sec-title">
            骨姿态
            <Help text="画布上选中实例后可直接拖骨：拖骨段或骨末端关节转单骨（FK）；开了自动 IK 拖单链末端时整链解算。骨角度是相对静息姿态的增量，和基础变换各走各的轨道；还没有关键帧时改角度 = 直接改静态骨姿态（不自动造帧）；已有关键帧而这一帧没有键帧时，改动只是预览，点「打关键帧」才记录；勾了时间轴栏「自动落帧」则在当前时刻直接写骨姿态帧。" />
            <span className="ci-sec-sub">{bones.length} 根</span>
          </summary>
          <div className="ci-actions ci-ik-row">
            <label
              className="ci-ik-label"
              title="画布上拖骨链末端时，沿唯一单链自动解算 IK；关闭后拖任何骨都只转单骨（FK）"
            >
              <input
                type="checkbox"
                data-testid="ci-auto-ik"
                checked={autoIk}
                onChange={(event) => onToggleAutoIk(event.target.checked)}
              />
              自动 IK
            </label>
            <button
              type="button"
              className="ci-btn ci-reset-pose"
              data-testid="ci-reset-pose"
              disabled={!inside || bones.every((bone) => Math.abs(boneValue(bone.id)) < 1e-6)}
              title={
                inside
                  ? '把所有骨角度复位到 0（静息姿态）；按当前落帧口径生效：自动落帧直接写帧，有关键帧改当前帧或留未落帧预览，无关键帧直接改静态骨姿态'
                  : '播放头不在这个实例的存在区间里，骨姿态不能改'
              }
              onClick={resetBones}
            >
              复位
            </button>
            <span className="ci-note" data-testid="ci-ik-status">
              {ikStatus}
            </span>
          </div>
          <div className="ci-grid">
            {bones.map((bone) => (
              <span
                key={bone.id}
                className={`ci-bone${selectedBone === bone.id ? ' on' : ''}`}
                onPointerDown={() => onSelectBone?.(bone.id)}
              >
                <span className="ci-label" title={bone.id}>
                  {bone.id}
                </span>
                <NumField
                  value={boneValue(bone.id)}
                  step={1}
                  disabled={!inside}
                  onPreview={(next) => previewPoseBone(bone.id, next)}
                  onCancel={cancelTransient}
                  onBaseline={captureBaseline}
                  onCommit={(next) => poseBone(bone.id, next)}
                />
              </span>
            ))}
          </div>
        </details>
      ) : null}
      </>
      )}
    </aside>
  );
}
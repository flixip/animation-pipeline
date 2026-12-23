# 剪辑区当前实现与交互（2026-12-20，随实现更新）

> 本文是剪辑区的现行口径：只记录**当前代码真实行为**，不再沿用旧 `channels / behaviors / groups` 模型。
> 历史调查与设计稿（`docs/reviews/2026-12-13-*`、`2026-12-14-clip-area-status.md`、`2026-12-18-clip-interaction-audit.md`、
> `docs/todos/todo-clip-area-handoff.md`、`hand-test-clip.md` 等）保留原文作追溯，顶部均已标注“历史文档”。
> 如果实现和本文冲突，先改代码再同步本文；不要按旧文档恢复已删除的能力。

---

## 1. 页面结构与数据流

一个 Vite app 内分「绘画 | 剪辑」；剪辑区是 `host/clip/`，通过顶部标题栏的工程胶囊切换/打开工程，`localStorage['anim.area'] = 'clip'` 进入剪辑区。

- **左栏**：片段清单（`ClipClipList`）+ 实例列表 + 固有素材（文字框 / 卡片）+ 其他素材（工程原型）。左右栏可拖边调整宽度、可收起；宽度与开合状态记在 `localStorage`（左栏 140–360px，默认 210px；右栏 190–460px，默认 258px）。
- **中间**：画布 `ClipStage`（上方工具条：播放 / 逐拍播放、时间读数、撤销、重读等）+ 底部时间轴区（主轴 `ClipMainAxis` 或进入某段后的片段内轴 `ClipTimeline`）。
- **右栏**：未选实例时是片段属性 + 节拍区 + 工程输出；选中实例 / 镜头帧时切到对应检查器（`ClipInspector` / `CameraInspector`）。
- **时间轴高度**可拖，高度记 `localStorage`。

数据写盘走 `host/clip/clip-doc.ts` 与 writer：clip 文件写 `clips/*.json`（走 `.bak`），工程级改动写 `project.json`（带 hash 回传）。片段编辑与工程编辑共用内存撤销栈（最多 30 步）：

- 片段编辑：Ctrl+Z / 顶栏「撤销」/ `CLIPLAB.undo()` 回退 writer `.bak`；刷新后栈清空，仍可退回 `.bak`。
- 工程编辑（拍点、画幅、fps 等）：写前存 `Project` 快照，撤销时按当前 hash 写回 `project.json` 并同步界面。
- 两类操作按最后写盘顺序后进先出，一次工具提交 = 一步撤销。

---

## 2. 数据模型

### 2.1 `project.json`（`contract/schema/project.ts`）

- `clips: { clip, file }[]`：播放顺序就是数组顺序；`clip` 是注册名（左栏显示），`file` 是相对工程根的 clip 路径。文档内 `id` 可以与显示名不同。
- `output: { w, h }`、`fps?`（1–240，缺省 30）、`framing`、`background?`、`camera?`（剪辑区取景框，缺省 400×300 居中）、`prototypes` 登记表、`marks?` 等。
- `beats?: { bpm?, beats: { at, intent?, note?, loop? }[] }`：**项目级唯一一份拍点表，单位是全片全局秒**；`loop: true` 表示循环拍点。渲染器不读拍点表。
- 拍点编辑全部经纯函数 `host/clip/beat-ops.ts` 校验并写回：BPM 只改值不重排；`按 BPM 生成` 从 0s 等间隔生成并覆盖现有拍点（片尾整点不生成）；重复/越界拒绝；`loop` 只接受布尔值。

### 2.2 `ClipCore`（`contract/schema/clip-core.ts`）

```ts
ClipCore = {
  id: string
  duration: number                 // 秒；>= MIN_DUR(0.1)
  background?: string              // 片段背景色覆盖（CSS 颜色）；缺省回落 project.background
  transitionIn?: { kind: 'crossfade' | 'dip' | 'morph' | 'reveal'; dur: number }
  exit: { kind: 'cut' } | { kind: 'fade'; dur: number }
  instances: ClipInstance[]        // 数组下标 = z 序：0 最后层（先画），越靠后越靠前
  camera?: { cx, cy, zoom, keys?: { t, cx, cy, zoom, ease? }[] }
}
```

`ClipInstance`：

- `id`、`proto`（绑定原型 kind；文字框 / 卡片固有实例写 `proto: ''`，分别带 `text` / `card`）。
- `existence: { at, dur, lane?, enter?, exit? }`：`at` 是 **clip 内绝对秒**；`dur >= 0.1`；`enter / exit = { dur, opacity?: [from,to] }`，渐入 + 渐出不能重叠、各自不超过 `dur`；`exit` 落到 0 的帧不再返回实例。`lane` 缺省按实例行自动排轨，同轨存在块不能重叠，轨道行从上到下 = 最前层到最后层。
- `placement: { x, y, rot, scale }`：`x/y` 是实例包围盒中心在画幅坐标的像素位置（原点左上角，1920×1080 居中为 960/540）；`rot` 度、顺时针为正；`scale > 0`，绕中心旋转/缩放。
- `pose?: Record<boneId, number>`：无骨轨道时的静态骨增量角（0 = 静息）。
- `motion?: { base?: { x?, y?, rot?, scale? }, bones?: Record<boneId, TrackKey[]> }`：**按通道存关键帧**，`TrackKey = { t, v, ease? }`，`t` 是**相对存在起点的局部秒**，范围 `[0, existence.dur]` 且严格递增。`ease` 写在段起点帧上，作用于到下一帧：`linear`（缺省）/ `inOut`（smoothstep）/ `hold`（定格）。第一帧前保持首帧，末帧后保持末帧；基础变换与骨姿态互不覆盖，合成顺序为「基础变换 × 骨姿态」。
- `spec?`：程序化素材（`engine: 'code'`）实例参数，缺省回落素材声明默认值。
- `props?` / `propTracks?` / `actionBlocks?`（程序化实例控制面试点）：`props` 是连续属性静态底值；`propTracks[id]` 是按局部秒（相对存在起点）的数值轨道；`actionBlocks` 是已落帧动作关键帧的可视分组 `{ id, actionId, label, at, dur, lockDur?, writes, base?, params? }`（`at+dur <= existence.dur`、id 唯一，`lockDur` / `base` 仅旧数据兼容、新加动作不写；`params?` 是带参数动作解析后的扁平参数表 `Record<string, string|number|boolean>`，由 `evaluateInstanceState` 取局部时刻之前最近一条带 params 的动作块作为 draw 的 `ctx.state` 边界状态，无参动作不覆盖）；`frameLocks?` 是锁帧对 `{ a, b }[]`（局部秒、`a < b`、两端都不超过 `existence.dur`，由 `contract/schema/clip-frame-lock.ts` 校验），表示两帧间隔固定、拖动任一端时连通锁帧簇整体平移。**全局帧口径（2026-12-23 统一）**：一帧 = 某一时刻实例的完整状态快照（基础四路 + 全部已知骨 + 全部属性）；手动打帧直接记录所有状态、不需要先选线；动作起止算普通帧，加动作 = 落动作键 + 在起止时刻补齐全状态帧。`contract/core-motion.ts::coreKeyTimes` 统一给出全局帧集合（基础/骨姿态键 + 动作起止帧 + 块外未落在动作写入区间内部的手动属性键）；动作块内（严格在 `(at, at+dur)` 中）的 30fps 采样键不另算帧。拖帧 / 删帧统一由 `host/app/frame-move.ts::moveFrame / removeFrame` 处理（锁帧簇算法在 `host/app/core-frame-locks.ts`）：**帧可以跨过其他帧**（把这一帧完整状态搬到新时刻、其他帧留在原地按时间重排），只有越界、落在已有帧同一时刻、动作起止帧互相跨过（时长 ≤ 0）、同属性动作块被拖成重叠才拒绝；拖单帧时动作起止帧保持另一端固定、按比例伸缩动作区间并映射块内采样键（区间里的其他手动全局帧留在原地，不被缩放带走）；锁帧簇整体平移且间隔固定。删动作起止帧连带删该动作块及区间键并清理相关 `frameLocks`，另一端帧保留为普通帧；`moveCoreActionBlock / resizeCoreActionBlock` 独立手柄 API 已移除。**加动作的自动缩帧与默认锁帧**：`bakeCoreAction` 目标区间超出 `existence.dur` 时，动作定义 `lockDur: true` 或已有起止帧被 `frameLocks` 锁住则视为已锁、抛错拒绝自动缩帧（右下 toast 提示）；否则自动缩到剩余可用时长（不足 `MIN_DUR=0.1s` 才报错）。动作定义 `lockDur: true` 在动作按最终时长落帧后，直接调用同一套 `frameLocks` 把起止帧锁住（时间轴显示金色虚线 +「锁」标签 + 端点金环），不再写块级 `lockDur` 或另做一套动作锁；旧工程的动作块 `lockDur` 在 `clip-doc` 读入与编辑时由 `migrateActionLocks` 折成 `frameLocks`。同实例子集合 `writes` 有交集的动作块不能时间重叠（互斥，首尾相接允许）；写不同属性可同时存在，由 `contract/prop-lanes.ts::layoutPropActionLanes` 排到第 3、第 4…条并行动作带。
- 实例 `id` 在片段内唯一；存在块结束与所有关键帧、镜头帧必须落在 `[0, duration]`；片段时长缩短不能截断任何实例，也不能短于子轨音频、最后镜头帧、出口渐出入口时长（下限见 §3.1「有效时长与拖拽缩短」）。

### 2.3 固有素材

**文字框（`text`）**：`content`、`fontSize`、`color`、`weight`、`lineHeight`、`align`（left/center/right）、`vertical`（top/middle/bottom）、`width`、`minHeight`、`fontFamily?`（sans/serif/kai/mono/latin）、`formula?`、`subtitle?`。

- 宽度限制换行，高度是下限、实际框高随排版增长，文字永不裁剪。
- `formula: true` 时 `content` 为裸 LaTeX（无 `$`），走 `runtime/math-tex.ts` 子集排版（分数、上下标、根号、常用符号）；普通文本不要写裸 LaTeX 记号。
- `subtitle: true` 是**屏幕 HUD 字幕**：固定在输出画幅底部安全区（底边距 `round(outH*0.07)`，水平居中，多行向上长），不吃 placement / motion / 镜头；只吃实例存在与透明度。视频导出保留，PPT 导出（画面、缩略图、拍点）整类剔除。

**卡片（`card`）**：`width`、`height`、`radius`、`fill`、`fillOpacity?`（0..1，缺省 1；0 = 只留边线）、`borderWidth`、`borderColor`、`borderStyle?`（solid / dashed）。旧字段 `fillTransparent` 只做读取兼容，新写入统一 `fillOpacity`。卡片平移/旋转/缩放仍走实例 `placement / motion`。

**变时长规则**：实例存在块或关键帧超出当前 clip 时长时，对应 clip 时长自动延后；拖动/添加实例不会丢失内容。

---

## 3. 时间、拍点与播放

### 3.1 主轴双视图

`ClipMainAxis` 有「时间轨 | 总览」两个视图（`clip-axis-view-timeline` / `clip-axis-view-overview`），默认时间轨，选择持久化 `localStorage['anim.clip.axisView.v1']`。

- **时间轨**（默认，全局编辑主视图）：`GlobalTimeline` 严格线性 `x = t * pps`，左侧 40px 标签列只有两行：
  - **时间行**（高 34px）：上半 20px 刻度，下半 14px 叠放橙色拍点菱形（不单独设节拍行/轨）。点/拖刻度 seek，双击刻度空白加拍点；点拍点选中并定位，拖拍点改时间（6px 内吸附片段边界 / 入口转场结束点）；命中区**只认菱形本体**，菱形上方刻度文字区和按钮盒四角不抢拍点事件。
  - **片段行**：紧凑蓝块（已播进度填充），单击选中、双击进入片段内轴；带入口转场的后段左缘叠 16×16 `⋈` 转场按钮。
  - **有效时长与拖拽缩短**：`clipEffectiveEnd(clip)` = 所有 `existence.at + existence.dur` 的最大值（空片段 0）；最短可缩时长 `clipMinDuration(clip)` = `max(0.1, 有效时长, 子轨音频 at+dur, 最后镜头帧 t, fade 出口 dur)`（`host/clip/clip-meta.ts`，纯函数）。主轴片段块右缘有 11px 拖拽手柄（`clip-gtl-clip-trim`，`useClipTrim`）：拖动只改本地预览不写盘，开始拖即退出自动适配并冻结 pps；拖到下限再往左夹在下限并显示 `该clip已无法缩短`，松手提交一次（进入统一撤销栈，`Ctrl+Z` 整步撤回）；预览会保留到提交 Promise 完成（`session.commit` 落盘）再清，跨段拖也等目标段加载+提交后才撤预览，避免松手闪回旧长度。`.clip-gtl-clip:hover` 只改背景/边框并抬 `z-index`（不用 `filter` 避免生成 stacking context 导致手柄与相邻片段层级抖动闪动）；拖动中片段 `z-index:6`。拖非当前片段松手会选中该段但不跳播放头（`pickClip(file, true)`），若会话尚未加载到目标段则排队等加载完再提交（`useClipDurationCommit`）。右栏片段时长输入框 `min=clipMinDuration` 并显示 `s · 有效 xx.xxs`；手输越界仍显示原有详细校验错误。总览视图暂不支持拖时长。
  - 播放头竖线贯穿两行；Ctrl+滚轮以指针为锚缩放，普通滚轮竖转横；工具行有「＋ 在播放头加拍点」与缩小/适配/放大。视图缩放 `pps`、适配态与滚动位置在从片段内轴/总览返回后保持上一次位置；点「适配」才重置。顶部常驻操作文案收成 `?` help 徽标（`clip-gtl-help`，悬停 title 显示全文）；点主轴片段（含当前段）都会清空音频/实例/镜头/拍点选中并切回片段面板（`pickClip` 不再因同文件提前 return）。
  - **适配规则**：`fitTimelinePps`（`host/clip/timeline-fit.ts`）先按整段塞进视口算 `viewportW/duration`，再用非音频片段块的平均时长算保底 `minBlockPx(72) / avg(blockDurs)`，取两者较大值并夹在 `[MIN_PPS, MAX_PPS]`。块多/长音频把整段压到平均块宽不足 72px 时不再硬塞，停在块宽下限，从时间 0 左端起始按当前缩放排布，右侧溢出横向滚动（滚轮竖向转横向，`host/clip/timeline-wheel.ts` 与片段内轴共用）。
  - **音频轨与对拍**：主轴主轨音频在片段行下方独立音频行（`GlobalAudioLane`，块 `clip-gtl-audio`），覆盖子 clip 时子轨不重复显示；子轨音频在片段内轴最下方（`ClipAudioLane`，块 `clip-tl-audio`），由 `AudioBlockView` 渲染（30px 高）。拖块体 / 左端裁切在 6px 内吸附拍点，右端裁切只改时长不吸起点（`host/clip/audio-lane-drag.ts`、`useAudioLaneDrag`）；对齐只改起点 `at`。工具行「音频对拍」（主轴 `clip-gtl-audio-align-beat`，片段内轴 `clip-audio-align-beat`）在 0.5s 容差内一键把音频起点对齐最近拍点（`host/clip/audio-beat.ts`：`snapAudioStart / alignAudioStarts / alignMainAudioToBeats / alignClipAudioToBeats`），子轨对齐越界自动延长 `clip.duration`。
- **总览**：`ClipAxisBlock` 大块 + 首帧缩略图（**卡片固定 228×128 = 16:9**，对齐 PPT 页缩略图；不再按时长比例横向拉长长片段，时长只显示在卡片底部 `本地/总时长`，时间比例看时间轨；片数多时横向滚动，视口可见 4–5 块），块内显示 `本地/总时长` + 进度光条 + 边界光线；**不渲染拍点/节拍轨**。点缝上方形转场按钮编辑入口转场；顶栏节拍 chip 在总览里是按钮，点击切回时间轨编辑拍点。注意总览块里显示的 `xx/xxs` 是对应段的 `filmT` 本地时间，不是相机镜头。

### 3.2 片段内轴

`ClipTimeline`（进入某段后替换主轴区）：存在块拖身/拖左右缘（改起点/时长）、拖出轨道换轨；程序化实例烘焙动作后，存在块内额外出现金色属性动作带（`clip-action-block`，`data-action-block-id/action-id/action-at/action-dur/lock-dur`），视觉对齐基础/姿态运动线（金色轨道线 + 小标签，非胶囊框），动作带本身 `pointer-events: none`、只做视觉分组，不作为独立拖拽/缩放手柄。**一帧 = 某一时刻的完整状态快照**：全局关键帧行（`ClipKeyMarks.tsx`，标题带下方、运动线上方）按 `contract/key-marks.ts::globalKeyMarks` 只画 `{ t }` 普通菱形，所有菱形 DOM/class 完全一致（`.clip-tl-key`，`data-drag="key"`、`data-key-t`），没有动作特殊身份、没有独立 `data-testid="clip-action-key-*"`，点击即可选中该帧，拖动即可移动整帧。**各条运动线只用圆点标自己通道的对应段**（不再按每线画菱形）：`contract/motion-lanes.ts::baseMotionLane / boneMotionLane` 把全局相邻帧区间投影到本通道，值变化或 `hold` 覆盖的区间才成段，圆点只取 `segments` 端点；`contract/prop-lanes.ts` 的属性金线按全局相邻帧投影本带属性变化（连续区间合并，端点吸附全局帧），圆点用单独的 `dots` 标在过渡段上的动作起止帧 + 块外手动属性键，动作中间 30fps 烘焙键与无关 base 帧不画点，且从未变值的常量属性轨道不占动作带。关键帧菱形拖动吸附（6px 按像素）块两端、标尺刻度与拍点：**帧可以跨过其他帧**（只把这一帧完整状态搬到目标时刻，其他帧留在原地按时间重排），拖动普通帧会同步迁移该时刻所有 motion / 属性键；拖动作起止帧时按 `host/app/frame-move.ts::moveFrame` 保持另一端固定、按比例伸缩该动作区间并映射块内采样键（区间里的其他手动全局帧留在原地）；锁帧簇（`frameLocks`，含动作定义默认锁帧产生的起止锁）拖动任一端整组平移且间隔固定。只有落在已有帧同一时刻、越界、动作起止互相跨过、同属性动作块重叠才会被拒。Ctrl/Meta 点选两帧（`useClipFrameSelection` 维护 `selectedKey / selectedKeys`，最多两帧，最后选为主帧）后，时间轴工具栏「锁帧/解锁帧」按钮（`ClipFrameLockButton`，`clip-lock-frames`）调用 `toggleFrameLock` 加/解锁；锁帧在全局帧行用金色虚线 `.clip-tl-frame-lock` 连两帧并带「锁」标签，端点在菱形上加 `.locked` 金环。叠到已有帧 / 越界 / 动作起止互跨 / 动作重叠等错误由 `ClipTimeline` 的 `showError -> onNotify` 走右下角 `ClipToast`（`clip-toast`，3.6s 自动消失，`info / warn`），不再塞进时间轴小格子；无 `onNotify` 时保留 `clip-tl-hint` 内联兜底。右栏 `ProcSection` / `ProcActions.tsx` 动作区为横排等宽动作按钮（`.ci-action-tabs` / `ci-action-tab-<id>`，默认不选中），点击后在下方级联出 `.ci-action-form` 卡片：第一行「时长 [46px] s」与参数（如「目标 [下拉]」）同行，第二行「锁定关键帧」checkbox（`ci-action-lock-<id>`），第三行左侧 meta（`N 帧`、`· 锁帧`、`自动缩到 X.XXs` / `超出（已锁帧）`）、右侧「添加」按钮（`ci-action-bake-<id>`）；动作定义 `lockDur` 或起止帧已在 `frameLocks` 时 checkbox 勾选并禁用且时长输入禁用，用户本次勾选则传递 `lockRequested=true` 走同一套 `addFrameLock` 写 `frameLocks`；溢出时勾选锁定走右下 toast 拒绝，未勾选自动缩到剩余时长。加动作成功后动作定义锁时长的起止帧统一走 `frameLocks`，时间轴上直接可见锁标志。镜头轨独立一行，镜头帧可拖、改 ease、删除。标尺与参考线按该 clip 的全局区间换算局部拍点，拖块边缘/关键帧/镜头帧可在 6px 内吸附拍点；选中后可点「对齐拍点」。循环拍点在标尺和区间带上高亮。

缩放/适配/滚轮集中在 `host/clip/useClipTimelineView.ts`（范围 0.5–400 pps）。打开片段默认适配态；`clip.duration` 或实例块时长变化且仍在适配态时自动重算适配并回到 `scrollLeft=0`（例如 2s 空音频占位导入 285s 长音频后自动缩到 72px 平均块宽，而不是停在 400pps 撑成 11 万像素宽）；手动缩放、拖块、拖镜头帧会退出适配态，点「适配」重新进入。滚轮：Ctrl/Cmd+滚轮以指针为锚缩放，普通竖向滚轮在横向溢出时转横向滚动（Shift+滚轮/横向滚轮/触控板横向照旧）。行区不再固定 120px 最小高度（仅空态 84px），实例行、预留空轨与音频轨依次紧贴，不再留大段空白。

轨道区最下方始终额外渲染一条 23px 空轨（`.clip-tl-row[data-spare='1']` / `clip-tl-spare-row`，高 `ROW_H + ROW_DIVIDER`），固定隔在最后一条实例轨与音频轨之间用于拖入：把存在块拖进这条空轨松手会在最下层新建一条轨道（`assignLane(clip, id, rows.length)`，原轨道中其余块保持不动），空轨高亮沿用 `data-drop='1'`；落点再往下不允许（CLIPLAB `moveBlock` 的行号超过 `rows.length` 仍拒绝）。拖拽换轨的行带测量包含这条空轨，因此拖到最下面/音频轨上沿会吸到空轨。

### 3.3 键盘与播放

- `Space`：按住并拖动 = 抓手平移画布；没拖动松手 = 播放/暂停（主轴播整部成片，片段内轴播当前段）；焦点在按钮上也生效，输入框里让路。
- `Ctrl+Space` / 左上「逐拍播放」：从当前播放头以 1× 播到下一拍暂停；**拍点播放途中再按一次 = 跳拍**：直接落到当前目标拍点，立刻继续播向下一拍（跨段按全局拍点继续）；末尾重新从 0 找第一拍；后面没有拍点则播到片段/全片末尾停。当前轴无拍点时按钮禁用。
- 普通播放与逐拍播放的循环规则：`project.beats` 中 `loop: true` 的拍点为循环起点，区间 `[L, R)`，`R` = **同一 clip 内**下一个拍点（没有则到该 clip 末尾），不跨 clip。普通播放在区间内回绕；逐拍播放 / 跳拍走逐拍目标，绕过回绕并正常停在下一目标，最终可跳出；视频导出不读 `loop`。
- `Ctrl+Z` 撤销；`Delete` / `Backspace` 按优先级删选中：拍点 > 镜头帧 > 关键帧 > 实例（删帧后保留实例选择，再按一次才删实例；按住自动重复不连删第二层；输入框里让路）。拍点与实例/镜头选中互斥，删拍点后清空选中。`F` 适配选中实例（没选适配画幅），`Ctrl+0` 适配画幅，`Esc` 取消正在拖的拍点。
- 普通播放在循环区间内手动 seek / 切轴会暂停并清在途逐拍目标，避免下一帧被拉回。

### 3.4 右栏节拍区

`ClipPanel` 的「节拍」区（未选实例/镜头时显示）：BPM 输入、`＋ 在播放头加拍点`、`按 BPM 生成`、`自动补拍本段`、`删选中`、`清空`（保留 BPM）、循环复选框（`选中拍点为循环拍点`）。`自动补拍本段` 是**显式工具**：

- `runtime/film-ppt.ts::autoClipBeats(clip, index)` 收集实例 `motion.base / motion.bones` 关键帧的绝对时刻 `existence.at + key.t`，跳过 `t=0`、入口转场窗口 `<= entryT`，相邻 ≤0.08s 合并，丢弃无视觉变化的保持段。
- `host/clip/beat-ops.ts::patchProjectAutoFillClipBeats` 只补当前段缺口（距已有/本轮新增拍点 ≤0.08s 视为已有），保留已有拍点、`note / intent / loop` 与 BPM；无新增不写盘。
- **PPT 计划只认 `project.beats`**；没有任何隐式自动聚类兜底。点「自动补拍本段」/ `CLIPLAB.autoFillClipBeats()` 才会把落拍写进拍点表。

---

## 4. 画布、左栏与编辑交互

### 4.1 左栏片段清单（`ClipClipList`）

- 标题 `片段 N`；无搜索时默认折叠只显示前 8 段（`CLIP_LIST_COLLAPSED_COUNT`），超过 8 段列表下方有 `显示更多（还有 N 段）` / `收起列表` 按钮；折叠后实例区不再被挤出首屏。
- 搜索框 placeholder `搜片段 / 实例 / 文本…`，有内容时右侧 `×` 清除并回焦，`Esc` 清空；下方显示 `匹配 X / Y 段` 或 `没有匹配`，无结果显示可搜范围提示。搜索时展示全部命中。
- 搜索核心 `host/clip/clip-search.ts` 与 `CLIPLAB.searchClips(query)` **共用**：trim + 小写后做连续字符子串匹配，大小写不敏感；匹配字段：片段名 → 片段文档 id → 实例 id → 原型 kind → 实例文本（含字幕与 LaTeX 原文）；`docs[file]` 未加载仍可按片段名命中。
- 排序：先按最佳命中来源档位（片段名 > 片段 id > 实例 id > 原型 > 文本），同档看从头/完全命中，多字段命中只做小计（≤+3），不让低档累加反超高档；同分保持工程顺序。命中行两行显示，主行 `<mark>` 高亮片段名，副行带来源标签 + 摘要（文本折单行截命中前后加省略号）。
- 点击命中行 / 当前片段行直接进入该片段；片段内轴时当前行高亮，主轴时不强制高亮。

### 4.2 实例、固有素材与其他素材

- 实例列表：显示每实例存在时间范围，点击选中、行尾 `→` 跳到起点；选中实例后画布叠加选中框/手柄（支持拖拽移动、拖角缩放、旋转柄旋转）；带骨实例显示骨架，可点骨、拖骨调 FK/IK 姿态；有骨绑定实例在未选中时隐藏骨架。
- 固有素材：点「文字框」创建 `text` 实例（宽度限宽换行、高度自动包裹），点「卡片」创建 `card` 实例；两者都不是原型，不进「其他素材」。
- 其他素材：列出工程登记的原型（`engine: 'fig' | 'code'`），空素材显示「空」并拦截加入（`EmptyMaterialError` / `materialIssue`）。点击加入新实例后自动居中并选中；超出片尾时自动延后 clip 时长。
- 程序化素材：`prototypes/<kind>/code.js` 按契约导出 `spec / inspect / measure / draw`（控制面可另声明 `properties / bindings / actions`），`draw(raster, box, spec, ctx)` 的 `ctx = { time, props, state }`：`time` 由播放/导出时间驱动，`props` 是连续属性求值，`state` 是最近带参数动作块的边界状态；`bindings` 支持静态写法（drag.props / click.action）与事件时计算（drag/wheel `apply(event, ctx)`、click `resolve(event, ctx)`，`ctx` 带 `props / state / box`、指针坐标以画布中心为原点）；`actions` 支持 `params`（choice/number/text）与 `expr(t, base, params)`，块参数随 `CoreActionBlock.params` 落盘。`draw` 内禁止 `Math.random`、DOM、网络等。源码断言与导出形状校验统一在 `contract/code-source.ts`（writer `POST /proto/code` 与前端 `CLIPLAB.registerMaterial` 共用同一校验），前端再用 blob import 验证导出形状。例子见 `projects/proc-cube/prototypes/cube3d/code.js` 与 `projects/belief-net/prototypes/belief-net/code.js`。

### 4.3 画布与镜头

- 画布以工程输出画幅（如 1920×1080）适配送入，支持滚轮以指针为锚缩放、缩放药丸（百分比 + / −）、空格/抓手平移、`F` 适配选中、`Ctrl+0` 适配画幅；左上显示播放头时刻与在场实例数，右上显示镜头倍率/镜头固定徽标。
- 选中实例后拖动/缩放/旋转在松手时提交，拖拽中即时预览；数值与缩放比例实时显示，写盘防抖（显示不放抖）。
- 镜头是片段级轨道 `camera`（不是实例通道）：`CameraInspector` 可改静态机位、`聚焦镜头` 给选中实例打镜头帧、`打镜头帧` 在当前时刻写/改帧、`固定镜头` 把镜头操作转换为画布移动；镜头帧可拖时间、改 ease、删除，并可在片段内轴对齐拍点。无 `camera` 时看完整画幅（等价 `cx=w/2, cy=h/2, zoom=1`）。
- 带骨实例：骨架叠加显示，拖骨按 FK（绕骨起点）或 IK（CCD，链式，自动成链）；选中骨仅显示当前骨绑定实例，权重/影响半径面板保留；`复位` 将所有骨角度归零；`自动落帧`（`autoKey`，画布拖拽自动打关键帧）与画布落帧独立于拍点自动补拍，别混淆。

### 4.4 属性面板与工程输出

- 选中实例：位置/尺寸/旋转等数值双向实时显示（保存防抖、显示不等）；有键帧的通道在播放头处插值显示；未选实例显示片段属性（时长、背景色、出口、入口转场）+ 工程输出（画幅、fps、视频/PPT 播放器 HTML 导出按钮与回执）。
- 文字框属性：内容、字号、颜色、粗细、行高、对齐、字体、公式、字幕；公式/字幕开关同一行不换行，长说明收进 `?` help。卡片属性：填充、边色、透明度滑条（0%=实心，100%=只留边线）、边线实线/虚线；滑条拖动即时预览，松手/失焦提交一次。
- 输出导出按钮：`视频播放器 HTML` / `PPT 播放器 HTML`，生成自包含单 `.html`（样式、脚本、`code.js` 源码、图片 base64 内联，零额外附件，`file://` 可打开）。

---

## 5. 成片与 PPT 导出（`runtime/film*.ts` / `tools/export-html.mjs`）

- **成片时间轴** `runtime/film.ts`：按 `project.clips` 顺序拼段，带入口转场（后一段开头 `dur` 秒）与出口 `fade`；`morph` 按 id + 同类型匹配实例插值（基础变换与固有属性），`reveal` 圆形揭示背景 + 圆内 morph；字幕单独进 `frame.subtitles`，不参与转场 morph；视频导出保留字幕。
- **两种只读 HTML**：
  - `html-video`：连续成片播放器（播放/暂停、进度、倍速、全屏等），时间轴是唯一驱动。
  - `html-ppt`：一 clip 一页；左侧缩略图竖条 + 右舞台 + 底栏（上一张 / 下一步 / 下一张 clip / 拍点计数 / 页码 / 全屏），只读，`?slide=N` 1-based 直跳。全屏隐藏左栏与顶栏；首帧缩略图与首页初始帧要保证有内容。
- **PPT 页计划** `runtime/film-ppt.ts::filmPptPlans`：
  - `entryT = index > 0 ? min(transitionIn.dur, duration) : 0`；首页不吃入口转场。
  - 本页拍点只取 `project.beats` 中落在本页的拍点（经 `beatTimesInClip` 从全局秒换算局部秒）；贴近项目拍点 ≤0.06s 的关键帧归到同一次点击，目标时刻 `max(拍点, 组内最后关键帧)`；没有项目拍点或本页无拍点就是 0 拍；无视觉变化的保持段目标丢弃；循环起止点强制保留。字幕整类剥除。
  - 每页产出 `{ entryT, beats, loops? }` 写入导出 payload，播放器只消费数字。
- **PPT 交互（`host/export/ppt-controller.ts`）**：
  - 静止态点下一步/空格/点画面 → 以 1× 播到下一拍（phase=`beat`）停住；拍点播放途中再点一次 = **跳拍**：直接落到当前目标拍点并立刻播向下一拍，不先停成 idle。
  - 最后一拍/无剩余拍点后下一步 → 进下一页；下一页若有入口转场先播转场（`autoPlay`），转场结束/落页后按顺序：① 落点正好是循环区间起点 → 自动进循环；② 下一页有拍点 → 自动从入口播到第一拍停住（**clip 开始视作一拍**）；③ 下一页无拍点 → 自动播到该页最后一帧停住。末页无剩余拍点且已在最后一帧时下一步禁用；转场目标是末页时下一张 clip 禁用。
  - 循环区间（`loops`）：到循环起点自动回绕 `[L,R)`；循环中下一步先播到循环终点停下并跳出，不立刻掉进下一个首尾相接的循环；若退出拍仍在播放途中再点一次则落到循环终点后直接去下一页自动续播。循环不跨 clip。
  - 「下一张 clip」/ 缩略图 / 上一张 / `jump()` 只落页，不自动起播（页入口本身是循环起点除外；跳页前先完成在途转场）；转场中途点击先落到转场终点，再按该转场是否 `autoPlay` 决定是否续播。
  - 字幕在 PPT 画面/缩略图/拍点中均不出现；旧 `ClipCore.pptLoop` / 「PPT 循环播放」已删除，**不要恢复**。

导出命令：`node tools/export-html.mjs <project-dir> --player ppt|video --out <file.html>`（由 writer `POST /export` 或右栏按钮调用同一编译链）。

---

## 6. 剪辑区结构化控制面 `window.CLIPLAB`（dev only）

接口类型 `host/clip/clip-lab.ts`，会话胶水 `host/clip/hooks/useClipLab.ts`，只读快照 `host/clip/lab/clip-lab-snapshot.ts`，纯编辑组合 `host/clip/lab/clip-lab-edit.ts`。只描述状态与动作，不模拟鼠标/像素；与 UI 共用同一条写盘链和撤销栈。

常用入口（完整方法与行为测试见 `animation-pipeline` skill §6 与 `tests/behavior/test_clip_agent_ops.py`）：

- 只读：`state()`（含 `clipIndex: { loaded, total }`）、`clip()`、`project()`、`instances()`、`timeline()`、`frame(t?)`、`materials()`。
- 定位与打开：`newClip()`、`openClip(file)`、`searchClips(query)`（与左栏搜索共用 `host/clip/clip-search.ts`，返回 `{ index, file, clip, clipId, matches }[]`；实例/文本命中需先等 `state().clipIndex.loaded === state().clipIndex.total`）。
- 编辑：`addInstance / addText / addCard / setExistence / moveBlock / removeInstance`、`keyPose / setPose / moveKey / removeKey / setKeyEase / solveIk / resetPose`、镜头系列、`setText / setCard / setSpec / setClipDuration / setClipExit / setClipTransition`。
- 工程与拍点：`setProjectOutput / setProjectFps`、`beatMap / setBeatMap / setBpm / generateBeats / addBeat / moveBeat / removeBeat / setBeatLoop / clearBeats / autoFillClipBeats`。
- 音频：`addAudio({ scope?, id?, at?, dur?, src?, sourceDur?, srcOffset?, volume?, muted?, snapToBeat? })`（无 `src` 建 2s 空占位，带 `src` 必须给 `sourceDur`，缺省 `scope` 跟当前轴）、`importAudio(scope, id, src, sourceDur)`（占位首次导入扩到源时长，子轨越界自动延长 `clip.duration`）、`setAudio(scope, id, patch)`（仅允许 `src / at / dur / srcOffset / volume / muted / sourceDur`）、`removeAudio(scope, id)`、`selectAudio(scope, id | null)`、`alignAudioToBeats(scope?, { ids?, tolerance? })`（默认容差 0.5s，只改 `at`，无拍点失败，不跨 clip 批量，返回 `moved` 块数）。
- 撤销：`undo()`（片段/工程共用栈）。

行为测试夹具现场生成临时工程（不读磁盘正式 fixture）：`tests/behavior/clip_scene.py::write_clip_project` 生成 `arm`、`empty`、`tex`、`rigidtex`、`cube3d` 原型与两段空片段 `clips/intro.json` / `clips/intro-2.json`。

---

## 7. 代码地图

| 路径 | 职责 |
|---|---|
| `contract/schema/clip-core.ts` | `ClipCore` / `ClipInstance` / 存在 / 关键帧 / 文字 / 卡片 / 镜头 schema 与边界校验 |
| `contract/schema/project.ts` | `Project` / `BeatMap` / 拍点 `loop` 字段 |
| `contract/schema/instance-kind.ts` | 实例 kind（card / text / proto）注册表：类型判别、显示标签与默认能力集中一处 |
| `contract/core-motion.ts` | 关键帧时间并集、通道与 ease 读取等只读换算 |
| `runtime/core-eval.ts` | 实例与片段纯函数求值（存在 gate、插值、渐入渐出、姿态合成）；关键帧采样共用 `runtime/sample.ts::sampleKeyed`（与镜头 `runtime/camera.ts` 同一套采样内核） |
| `runtime/color.ts`、`contract/code-source.ts` | 颜色解析/插值公共内核；程序化素材源码断言与导出形状校验 |
| `runtime/core-card.ts`、`runtime/text-box.ts`、`runtime/math-tex.ts`、`runtime/subtitle.ts` | 固有卡片/文字/LaTeX/字幕几何与排版 |
| `runtime/camera.ts`、`runtime/bones.ts`、`runtime/pose.ts`、`runtime/weights.ts` | 镜头、骨链、IK、权重 |
| `runtime/film.ts`、`runtime/film-transition.ts`、`runtime/film-ppt.ts`、`runtime/film-types.ts` | 成片拼接、转场/morph/reveal、PPT 页计划 |
| `runtime/beat.ts` | 拍点表规范化、循环区间/回绕、片段内拍点换算、吸附、逐拍目标 |
| `host/clip/ClipShell.tsx` | 剪辑区壳：组合左右栏/画布/时间轴与各控制 hook，不再直接堆播放、撤销、选择路由与快捷键细节 |
| `host/clip/clip-playback.ts`、`useClipTransport.ts` | 播放/逐拍/循环/时间推进纯函数与传输控制 hook |
| `host/clip/clip-write-queue.ts`、`useClipUndoBridge.ts` | 工程写盘队列与片段/工程统一撤销桥接 |
| `host/clip/clip-selection.ts`、`useClipSelection.ts` | 选中删除目标判定与右栏面板路由纯函数 / 钩子 |
| `host/clip/clip-shortcuts.ts`、`useClipShortcuts.ts` | 全局快捷键判定纯函数与监听绑定 |
| `host/clip/ClipMainAxis.tsx`、`GlobalTimeline.tsx`、`BeatLane`（`host/components/clip/BeatLane.tsx`） | 主轴双视图、时间轨、拍点叠加 |
| `host/clip/ClipTimeline.tsx`、`ClipBlock.tsx`、`clip-drag.ts`、`clip-lanes.ts` | 片段内轴、存在块/关键帧/镜头帧拖拽与吸附 |
| `host/clip/ClipStage.tsx`、`clip-stage-math.ts`、`clip-stage-hit.ts`、`clip-stage-end.ts`、`clip-stage-paint.ts` | 画布壳 + 手势纯数学/镜头与卡片换算、点选命中、松手/取消决策、单帧绘制；另有 `clip-draw.ts`、`clip-transform.ts`、`clip-bones.ts`、`clip-scale.ts` |
| `host/clip/ClipPanel.tsx`、`ClipInspector.tsx`、`CameraInspector.tsx`、`InspectorFields.tsx`、`clip-inspector-state.ts` | 右栏片段/实例/文字/卡片/镜头/节拍/输出面板；独立字段组件与面板派生逻辑单独成文件 |
| `host/clip/ClipClipList.tsx`、`clip-search.ts` | 左栏折叠 + 搜索、UI 与 CLIPLAB 共用搜索核心 |
| `host/clip/clip-spans.ts` | 主轴总览与全局时间轨共用的片段累计起点 / 总时长纯函数 |
| `host/clip/clip-meta.ts`、`useClipTrim.ts`、`useClipDurationCommit.ts`、`useTimelineDockResize.ts` | 片段有效时长/最短下限与拖拽夹取纯函数、主轴右缘拖时长 hook、跨段提交排队、时间轴高度拖拽 |
| `host/components/clip/GlobalClipRow.tsx` | 主轴时间轨片段行（选中/进入/转场钮/右缘拖时长手柄） |
| `host/store/storage.ts` | `localStorage` 读写守卫（隐私模式 / JSON / 默认值）统一助手 |
| `host/clip/beat-ops.ts`、`clip-beat.ts`、`clip-undo.ts` | 拍点补丁、对齐、统一撤销栈 |
| `host/clip/audio-{base,read,edit,import,geometry}.ts`、`audio-beat.ts`、`audio-lane-drag.ts`、`useAudioLaneDrag.ts` | 主/子轨音频数据与纯编辑、导入、拖拽吸附拍点、一键对拍 |
| `host/components/clip/{GlobalAudioLane,ClipAudioLane,AudioBlockView,GlobalAudioAlignButton,AudioInspector,AudioFilePicker}.tsx`、`host/clip/lab/clip-lab-audio.ts` | 音频轨道/属性坞/文件树导入 UI 与 CLIPLAB 音频操作 |
| `host/clip/hooks/useClip*.ts`、`useClipLab.ts`、`clip-lab.ts`、`lab/*` | 会话数据、CLIPLAB 控制面 |
| `host/export/*`、`tools/export-html.mjs`、`tools/export-assets.mjs` | 单 HTML 编译、视频/PPT 播放器壳与控制器 |
| `writer/*` | 工程读写、`POST /export`、`POST /proto/code` 等写路由 |

---

## 8. 文案与标签（UI 核对基准）

- 顶栏：`工程` 下拉 / `绘画 | 剪辑` / 当前工程路径；右栏输出按钮 `视频播放器 HTML`、`PPT 播放器 HTML`。
- 左栏：`片段 N`、`＋ 新建`、`搜片段 / 实例 / 文本…`、`匹配 X / Y 段` / `没有匹配`、`显示更多（还有 N 段）` / `收起列表`、`实例`、`固有素材`（`文字框`、`卡片`、`♪ 音频`）、`其他素材`（空素材标 `空`、`code` 标程序化）。
- 工具栏：`播放`、`逐拍播放`、`撤销`、`重读`、`自动落帧`、`＋ 打关键帧`、`对齐拍点`、`音频对拍`、`镜头固定` / `镜头固定` 徽标。
- 音频属性坞：`audio-inspector[data-scope='main'|'clip']`、`audio-pick-file`（`选择音频… / 替换音频…`）、`audio-volume`、`audio-muted`、`audio-at / audio-dur / audio-offset`、`audio-remove`。
- 节拍区：`节拍`、`BPM`、`＋ 在播放头加拍点`、`按 BPM 生成`、`自动补拍本段`、`删选中`、`清空`、`循环`、`选中拍点为循环拍点`。
- 画布：`镜头固定` 与 `镜头 x.xx×` 徽标、缩放百分比与 +/− 按钮、`%` 数值。
- 注意：`循环播放`、`PPT 循环播放`、`循环 clip`、`行为块`、`通道（旧 behaviors 语义）` 都是已废弃口径；现行文案统一用「拍点」「循环拍点」「片段」「实例」「存在块」「关键帧」。`通道` 仅用于指基础变换/骨姿态的关键帧通道。

---

## 9. 验证命令

```powershell
npm run check          # tsc + check-layers + check-size + check-migrate + vitest，全绿
npm run check:types
npx vitest run         # 148 文件 / 1199 条（2026-12-20）
E:\miniconda3\python.exe -m pytest tests/behavior/test_clip_agent_ops.py -q
E:\miniconda3\python.exe -m pytest tests/behavior -q
```

- 单测覆盖：`tests/schema/clip-core.test.ts`、`tests/unit/core-eval.test.ts`、`tests/unit/core-motion.test.ts`、`tests/host/core-edit.test.ts`、`tests/host/clip-drag.test.ts`、`tests/host/clip-spans.test.ts`、`tests/unit/beat.test.ts`、`tests/unit/film-export.test.ts`、`tests/host/ppt-controller-*.test.ts`、`tests/host/clip-search.test.ts`、`tests/projectops/export-html.test.ts` 等。
- 行为测试需要本机 writer / Vite / Playwright 环境；临时工程与写盘验证不污染正式工程。
- 门禁现状（2026-12-20）：`npm run check` 全绿。`check-layers` 已覆盖 `host/clip`（0 违规），`check-migrate` 已挂入 `check`；`check-size` 用根目录 `debt.json` 冻结 62 条存量超线（只许降不许涨，新增超线直接红），修好后从账本删除并下调 `count`。存量拆分属于后续重构项，不要当功能回归。
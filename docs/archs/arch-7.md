# arch-7 · 素材、程序化实例与可选视窗

> 状态：**二版**（2026-12-22，补“属性与事件绑定、连续动作包装、自动落帧与绘画区预览”口径；同日调整顺序：绘画区预览与自定义包装先行，剪辑区首版只做属性面板调属性落帧与直接消费动作，姿态动作包装后置；剪辑区画布鼠标事件不排除，后续按分工接入）。同日 `cube-pilot` 小试点、绘画区自定义动作包装首版与剪辑区时间轴动作块已落地（K12 修正为关键帧分组手柄），契约与运行时实现记录见文末 K10 / K11 / K12；2026-12-23 继续落地 K13 统一帧模型 / 锁帧与 K14 事件时计算绑定、带参数动作、边界状态及信念之网迁移。
> 承 arch-0 A13（3D 对剪辑区是输入/图层，不是平台能力）、arch-1 B10（素材与实例是一层原型）、arch-1.6 H5（`engine: 'code'`）、
> `docs/clip-area.md`（现行 `ClipCore` 与渲染链路）。
> 这一份定的是**素材模型与 3D 扩展的大方向**：程序化实例如何统一进入剪辑区，视窗何时存在、draw 归谁所有，以及程序化实例的控制面（属性、事件绑定、连续动作包装与自动落帧）。

---

## K1 · 五条定调

**1. 素材是定义，实例是落地，图层是剪辑区里的角色。**
一套可复用的内容定义叫**素材（原型）**；把它放进 clip、给了存在时间/位置/变换/参数，就叫一个**实例**；实例在 clip 的 `instances` 数组里占一个绘制位置，这个位置就是**图层**。视频、图片、几何图形、文字、卡片、SVG、程序化场景、3D 场景，进了剪辑区都走同一条路：实例 → 图层 → 画到输出画幅。

**2. 剪辑区里能被看见的实例，统一理解为「程序化实例」。**
实例不是预烘焙的固定像素，而是由解释器按**定义 + 状态 + 时间**每帧求值画出来的：

```
程序化实例 = 素材定义 + 状态（存在 / placement / 基础关键帧 / 姿态 / spec）+ 表现方式
```

- **素材定义**：几何数据、SVG 路径、3D 场景数据、`code.js`、文字/卡片固有数据；
- **状态**：渐入渐出、基础变换关键帧、姿态关键帧、参数；
- **表现方式**：怎么把状态变成画面。可以直接画到 2D 世界平面，也可以先经过内部视窗投影再贴出来；
- **操作方法**：实例可被编辑的能力。基础关键帧是通用操作面；姿态/骨骼是几何素材额外挂上的；视窗相机是视窗型素材可选的；`spec` 参数是程序化素材自己的；属性声明、事件绑定与连续动作包装构成程序化实例的控制面（见 K7）。

**3. 几何素材本质也是程序化实例，只是绘画台给它接上了操作方法。**
不再把「几何素材」和「程序化素材」当成本体上的两类东西：

- 几何素材（`engine: 'fig'`）：前置流水线是绘画台，作画产出结构化几何数据，绘画完成后自动接上**基础关键帧变化 + 姿态/骨骼变化**等操作方法；
- 程序化素材（`engine: 'code'`）：前置流水线是写脚本/调接口，产出 `code.js`；
- SVG 实例：可以只有矢量路径数据，**没有 fig 几何，也没有视窗**，但解释器能算包围盒、能画出来，照样可见，照样能打基础关键帧；
- 未来的 3D 绘画台素材：前置流水线是三维作画，产出三维数据，通常配一个默认视窗。

它们的共同点是**都有前置生成方法，运行时都由解释器按数据/代码求值并画出来**。区别只在定义结构、解释器和可挂的操作面，不在「是不是素材」或「有没有资格进剪辑区」。

**4. 视窗是程序化实例的一种可选表现方式，不是素材本体，也不是可见性的前提。**
视窗是一种「看到变化」的办法：当实例内部是一个非 2D 平面的空间（比如三维场景），需要相机/投影把它压成一张画面时，才用得上视窗；一个自定义 SVG 实例没有视窗也能被看见。2D 素材不需要视窗；3D 通常需要视窗，但视窗能力本身是可选的、可关闭/固定的。

**5. draw 有两种所有权：平台默认 draw 是增值能力，素材自绘 draw 是保留的逃生口。**

- **不写 `draw`**：平台按声明式字段模型提供默认 `draw` 并求值。因为内部对象、时长、活动/静息状态都在声明结构里，平台自动获得内部时间轴、动静统计、逐项手调、复位、关键帧等管理能力。
- **自己写 `draw`**：素材自绘，平台只负责调度、存在、基础变换、合成。保持现有行为（`ctx.time` 原样可用），只是不享受平台对内部结构的可观测、可手调能力。
- 两种是**能力差异，不是错误**：**不迁移任何现有素材，不要求声明 `static / animated`，不加警告，不做兜底冻结。** 平台只新增一个默认 draw，作为声明式素材的可选便利。

---

## K2 · 为什么同一个镜头能同时“看到” 2D 和 3D

现行实现是**所有表现方式最后都落到同一张二维世界平面**，再由剪辑镜头统一取景：

```
程序化实例
 ├─ 直接绘制型（fig / SVG / text / card）
 │     └─ 按实例基础变换直接画进 1920×1080 世界平面 ─┐
 │                                                    ├─→ 图层顺序（画家算法）→ clip 镜头（cx/cy/zoom）裁切 → 输出画幅
 └─ 视窗型（3D 场景等）                               │
       └─ 内部状态 → 层内相机/投影 → RGBA 画幅 ───────┘
```

具体到代码：

1. **直接绘制型**：`host/clip/clip-draw.ts` 的 `drawClipLayer` 用实例的 `x/y/rot/scale` 直接画到世界平面（fig 几何、文字框、卡片都走这里）。
2. **视窗型**：以 `projects/paper-hook/prototypes/hookscene/code.js` 为例，它自己维护 `CAM_FRONT / CAM_TOP` 和 `project(x, y, z)`，把三维点投到 1920×1080 设计坐标，再用 `raster.path` 当 2D 图形画出来；`measure()` 返回整张 `1920×1080` 的平面框。
3. **外层剪辑镜头**：`runtime/camera.ts` 的镜头只有 `cx / cy / zoom`，没有旋转、俯仰、透视和深度；`host/components/clip/film-paint.ts` 的 `stageViewOf` 只是平移 + 等比缩放 + 裁切。

所以“镜头能看到 3D”不是外层镜头进入了三维空间，而是：**视窗先把三维压成一张二维画面，外层镜头再对这张画面取景。** 两个镜头互不认识，各管一段。

**推论：**

- 图层顺序就是实例顺序（`instances` 数组下标，先画在后、后画在前），不是深度排序；
- 没有全局深度缓冲：视窗内部的遮挡归它自己算，视窗和外部 2D 图层之间只有“谁盖住谁”的平面覆盖关系，没有“2D 卡片被 3D 楼房局部挡住”；
- 字幕 `subtitle: true` 是屏幕 HUD，在镜头之后画，永远不吃镜头，这个口径不变。

---

## K3 · 基本盘与扩展：2D 世界不需要视窗

### 剪辑区的基本盘是 2D 世界

剪辑区本身就是那个 2D 世界，带有唯一的全局 2D 镜头（`clip.camera`）。直接绘制型实例的局部坐标经 `placement/motion` 直接落到世界平面：没有内部相机、没有投影、没有独立帧缓冲。它有自己的局部坐标和包围盒，但那叫**几何范围**，不叫视窗。

**不给 2D 素材套视窗的理由：**

- **不制造多余坐标反算**：选中、拖拽、对齐、镜头聚焦、卡片标注都直接在世界平面算，不用穿过素材视窗；
- **不降级 2D 强项**：文字/LaTeX 清晰排版、矢量边缘、笔画编辑、骨骼姿态、卡片/字幕定位都依赖“直接在世界平面重绘”；包进视窗容易变成视窗里的一张糊图；
- **不制造双相机冲突**：剪辑镜头拉近时语义明确是推近世界；若素材还有内部视窗，就要解释“拉近视窗框还是推内部相机”；
- **不限制 2D 扩展**：以后加图片、视频、任意 2D 图元都直接做平面图层，不用先包一层视窗。

### 视窗是可选能力，不是 layer 类型

| 含义 | 现在是否成立 | 口径 |
| --- | --- | --- |
| **合成层** | 成立，且是现行模型 | 直接绘制型和视窗型实例都是二维合成平面上的层，共享顺序 / 变换 / 透明度 / 镜头 / 转场 |
| **空间层** | 不成立 | 没有全局 3D 场景图、深度、共享相机；不能要求 2D 标注自动跟随 3D 物体或与 3D 物体互相遮挡 |

因此区分两种未来形态：

- **视窗型实例（默认、近期）**：一个程序化实例选择「视窗型表现方式」，内部自带相机/投影，输出一张画面，作为图层叠到 2D 舞台上；与 `hookscene` 同一模型，只是换成由三维绘画台产出的素材。
- **共享 3D 舞台（将来真需要时）**：多个 3D 物体放进同一个三维场景，由舞台统一持有相机和深度，物体之间真实遮挡；2D 标注通过“世界点 → 屏幕”的投影锚点挂上去。这是新的场景容器能力，不是把每个 2D 图元改成 3D 平面。

**选型线：** 只要 2D 标注只需要叠在 3D 画面上、由剪辑镜头做推拉裁切，视窗型实例就够；一旦要求外层镜头绕 3D 物体转、2D 标注跟着物体走、2D 与 3D 互相遮挡，才升级为共享 3D 舞台。

---

## K4 · 透明画布：只属于视窗型表现

先说清两种情况的区别：

- **没有视窗（直接绘制型）**：根本没有独立画幅和帧缓冲，只往世界平面画自己有的东西；没画到的地方自然就是空的，不存在“背景透明”开关。
- **有视窗（视窗型）**：必须先把内部空间投到一张自己的画幅上，这张画幅默认清成透明 RGBA；才有“视窗背景透明 / 可选天空盒 / 环境光分开”的问题。

三维绘画台里看到的“画布”其实混了四件事，导入剪辑区时必须分开：

| 组成 | 是什么 | 进不进素材 |
| --- | --- | --- |
| **编辑工作区** | 网格、坐标轴、辅助线、选中框、绘画台背景色 | **不进**。这是编辑器 chrome，不是成片内容 |
| **取景视口** | 相机位置/朝向、FOV、宽高比、near/far、裁切框 | **进**，作为视窗型素材的默认视口；剪辑区可覆盖 |
| **可见背景** | 天空、纯色底、地面 | **可选**。默认透明；素材设计本身需要背景时才显式开启 |
| **环境配置** | 环境贴图、雾、环境光，用于照亮/反射 | 与可见背景分开存；背景透明时仍可保留环境效果 |

**结论口径：3D 素材导入剪辑区时，不携带绘画台的工作画布，携带「内容 + 默认取景视口」；可见背景默认透明。**

### 透明视窗的要求

- **RGBA 输出**：视窗渲染清屏为 `alpha = 0`，不画不透明天空盒/地面，只画素材本体和它自己的特效；透明区域露出下层（比如教室墙面、黑板、2D 卡片）。
- **边缘干净**：用预乘 alpha / 抗锯齿处理，避免 3D 物体边缘出现黑边或白边。
- **不烘焙位图**：像 fig 几何一样每帧按当前输出分辨率重新渲染，镜头推近不糊，透明边缘也不因缩放变脏；导出时同样重渲染，不存一张固定截图。
- **阴影归属**：透明背景上没有“接影子的地”。要么素材自己带 shadow catcher（只保留阴影 alpha 的接影面），要么让素材输出一块柔和的脚底阴影；否则物体像悬空。
- **画幅与可视包围盒分开**：透明视口有固定宽高比（比如 16:9），但画面里物体实际占多少是另一回事。剪辑区的选中、对齐、聚焦、命中用**可视包围盒**，不能用整个透明视口框，否则透明区域一大，点选和镜头聚焦都会发飘。

---

## K5 · 素材的分类：看流水线、操作面和表现方式

| 例子 | 前置生成流水线 / 数据 | 运行时解释器 | 操作方法 | 表现方式 | draw 归属 |
| --- | --- | --- | --- | --- | --- |
| 文字框 / 卡片 / 音频 | 剪辑区固有创建 | 固有绘制 / 播放 | 基础关键帧（音频为播放控制） | 直接绘制 / 音频播放 | 平台固有 |
| 几何素材（绘画台） | 绘画台作画，存几何数据 | `engine: 'fig'` | 基础关键帧 + 姿态/骨骼 | 直接绘制，无需视窗 | 平台（fig 解释器） |
| 自定义 SVG 实例 | SVG 路径/矢量数据（或代码生成） | SVG 解释器（未来） | 基础关键帧 + 自身参数 | 直接绘制，无 fig 几何、无视觉视窗 | 平台默认或自绘均可 |
| 程序化素材（自绘） | 写 `code.js` / 快速注册 | `engine: 'code'` | 基础关键帧 + `spec` 参数 | 直接绘制为主；也可内部选择视窗型输出 | 素材（`draw`） |
| 场景式程序化实例（信念之网 / 线索墙） | 图数据 + `code.js`，自带场景、内部投影与交互 | `engine: 'code'` | 基础关键帧 + 连续属性 + 事件绑定 + 固有动作包装 | 直接绘制（内部投影压平）；无须单独视窗 | 素材（`draw`） |
| 声明式程序化素材（未来） | 字段/节点/时间轴声明 | 平台声明式解释器 | 基础关键帧 + 声明通道 | 直接绘制或视窗型 | 平台默认 draw |
| 3D 绘画台素材（未来） | 三维绘画台作画，存三维数据 | 未来的 3D 解释器 | 基础关键帧 + 可选姿态/参数 + 可选视窗相机 | 视窗型：内部投影 → RGBA 画幅 → 合成 | 平台默认或自绘均可 |
| 图片 / 视频（未来若加入） | 外部素材导入 | 媒体解释器 | 基础关键帧 | 直接绘制，无需视窗 | 平台固有 |

这张表的重点：

- **流水线和编辑器可以继续长，剪辑区的图层模型不变。** 新增一种素材 = 新增一种定义 + 解释器/可选表现能力，不是新增一套剪辑区逻辑；
- **可见性不依赖几何，也不依赖视窗**：SVG 就是反例——无 fig 几何、无视窗，依然是一个完整可动画、可镜头聚焦、可导出的实例；
- **操作方法按能力和来源挂载**：基础关键帧所有实例通用；姿态/骨骼是绘画台素材挂上的；视窗相机是视窗型素材可选的；
- **draw 归属决定平台能看见多少内部**：平台默认 draw 能管理内部时间轴和静息/活动项；素材自绘则是黑盒，只保留现有自由度。

---

## K6 · 未来素材契约的形状（方向，不在本期落 schema）

下面只定字段归属，不定 TypeScript 名字和 zod 细节；落地时必须走契约迁移（arch-0 A14）。

```
素材定义（prototype）
  kind
  engine                 // 解释方式：fig / code / SVG / 未来 3D 解释器
  source                 // 几何数据 / SVG / 脚本 / 三维数据引用
  fields?                // 声明式字段/节点/时间轴：平台默认 draw 的输入
  properties?            // 连续属性声明（可含内部属性）：公开给面板/动作的通道
  bindings?              // 事件绑定：drag / wheel / click / 带目标按钮 → 写属性或触发动作
  actions?               // 固有连续动作包装：t 的表达式、参数、默认 dur / 锁定、可挂触发
  draw?                  // 可选：省略 = 平台默认 draw；提供 = 素材自绘，平台不解释内部
  measure?               // 可视包围盒：平台默认 draw 从声明结构算；自绘可提供兜底
  operations?            // 可挂操作面：基础关键帧之外，是否支持姿态、视窗相机等
  defaultViewport?       // 仅视窗型表现才有：默认相机、投影、宽高比、near/far
  backdrop?              // 仅视窗型表现：缺省 transparent；可选纯色/天空等
  environment?           // 与可见背景分开：光照/反射环境

实例（ClipInstance）
  proto / spec           // 现有字段
  existence / placement / motion   // 现有字段
  pose?                  // 已有：几何素材的姿态
  propertyValues?        // 方向：连续属性当前值（含内部属性）
  propTracks?            // 方向：自动落帧后的连续属性轨道（字段形状待契约迁移再定）
  viewportOverride?      // 方向：仅视窗型表现可覆盖默认视口（未来需要时再加）
```

### draw 所有权与能力差异

| | **平台默认 draw（声明式）** | **素材自绘 draw（命令式）** |
| --- | --- | --- |
| 作者写什么 | 声明字段/节点/时间轴结构，不写 `draw` | 提供 `draw(raster, box, spec, ctx)` |
| 谁绘制 | 平台声明式解释器求值并绘制 | 素材自己绘制 |
| 平台能否看懂内部 | 能：可枚举对象、通道、状态 | 不能：只看到整体画面和 `measure` 外框 |
| 内部动画时长 | 声明结构里就有，平台直接知道 | 作者自己读 `ctx.time` 控制；不需额外声明 |
| 同时几个在动、几个静息 | 平台逐项求值，能统计、能列出/高亮 | 看不到，由素材内部自行处理 |
| 手调 / 关键帧 / 复位 | 可按内部对象和通道编辑、复位、打帧 | 只能调 `spec` 里 `inspect` 暴露的顶层参数 |
| 迁移 / 警告 | 新能力，不要求旧素材迁移 | 保持现状：不声明类型、不警告、不冻结时间 |

### 边界

- **ClipCore 保持最小**：素材专属字段不进 `ClipCore`，留在素材定义或 `spec` 里；通用字段只有位置/时间/变换/姿态/透明度/镜头这些；
- **平台默认 draw 不是魔法**：它只能解释平台声明式字段模型（节点/几何/变换/显隐/时间轴轨道/参数）；表达不了的效果才落到自绘 `draw`，不把声明式模型膨胀成通用编程语言；
- **`measure` 是通用底线**：所有程序化实例必须有可视包围盒（平台默认 draw 从声明结构算，自绘由 `measure` 报或解释器兜底）；选中、对齐、镜头聚焦都靠它；
- **`defaultViewport?` 是可选表现能力**：不是每个实例都有，2D 素材永远不需要；没有它也能正常渲染、打关键帧、导出；
- **默认视口归素材，取景结果归图层**：素材定义给的是“初始怎么看”，剪辑区镜头做的是“把压平后的画面怎么裁切放大”；两层职责不混；
- **动作包装只包连续属性**：包装的输出通道必须是已声明的连续属性（可含内部属性）；离散值只做参数或边界状态；
- **事件绑定是交互唯一来源**：没有绑定的拖拽/点击/滚轮不产生交互；固有动作表达式归素材作者，普通使用者在动作面板只触发、选目标、按契约调允许的参数；
- **不新增第二套 schema / 第二套渲染路径**：编辑器和导出播放器共用同一个解释器与 `film-paint` 绘制链。

---

## K7 · 属性、事件绑定与连续动作包装

这一节定程序化实例的**控制面**：实例可以被怎么操作、操作触发后画面怎么变、变化怎么落到时间轴。
它和 draw 所有权是两条正交的线：draw 负责画面，属性 / 事件 / 动作契约负责可控性。场景式程序化实例（信念之网、线索墙等）是这套控制面的首批对象，姿态动作包装随后接入。

### 7.1 三层控制面

| 层 | 作用 | 例子 |
| --- | --- | --- |
| **属性** | 实例暴露的连续量，平台可读写、可插值、可落轨道 | 公开属性 `yaw / pitch / zoom`；内部属性 `focusX / focusY / focusMix / dimMix / hudAlpha`（参与动作但不进属性面板） |
| **事件绑定** | 声明实例“能被怎么操作”；无绑定则无交互 | 拖拽 → 写 `yaw / pitch`；滚轮 → 写 `zoom`；点击命中节点 → 触发 `select(id)` |
| **连续动作包装** | 一个或多个连续属性在一段时间上的变化；本质是关于 `t` 的表达式，平台自动落帧；可选挂触发 | `select(target)` 一次包住镜头、缩放、成环、变暗、标题渐隐；姿态「挥手」包住一组骨骼角度帧 |

三条规则：

- **只有连续属性能进包装和插值。** 离散量（节点 id、选中项、显隐开关）只做包装参数或边界状态；视觉上想柔和，就配一个 `mix / alpha` 连续通道。
- **事件绑定是交互唯一来源。** 绘画区和剪辑区预览只启用契约里绑定的交互；平台不硬编码“场景画布可以拖”“点一下就会动”。
- **触发与动作分离。** 动作包装可以先作为纯时间轴动作存在，再挂触发；触发器只决定“何时把动作放进时间轴 / 开始试播”，不决定动作怎么动。

### 7.2 属性契约与事件绑定

属性声明至少包含：`id / label / 分组 / 类型 / 是否连续 / 范围或枚举 / 默认值 / 是否外显（内部属性不进面板）/ 是否可写`。动作包装的输出通道必须是已声明的连续属性。

事件绑定声明事件的来源、目标解析方式，以及它写属性还是触发动作：

```
properties:
  yaw   { type: 'number', continuous: true, range: [-3.14, 3.14], default: 0.55 }
  pitch { type: 'number', continuous: true, range: [-1.05, 1.05], default: -0.12 }
  zoom  { type: 'number', continuous: true, range: [0.6, 1.9], default: 1 }

bindings:
  drag  -> writes { yaw: dx, pitch: dy }
  wheel -> writes { zoom: wheel }
  click -> hitTest pick(x, y) -> nodeId | null
           nodeId -> trigger select(target = nodeId)
           null   -> trigger clear

actions:
  select(target): 连续动作包装（表达式），默认 dur 0.8s，可调、可锁
```

- **持续操控绑到属性**：`drag / wheel` 这类连续输入直接写连续属性，没有自己的动作块；既支持旧的静态 `drag.props` 映射，也支持事件时计算 `drag.apply(event, ctx) / wheel.apply(event, ctx)`（`ctx` 带当前 `props / state / box`，指针坐标与 `draw` 同一坐标系、画布中心为原点）。
- **离散触发绑到动作**：`click` 命中目标、带目标按钮等调用动作包装；静态写法是 `click.action`（固定 action id），事件时写法是 `click.resolve(event, ctx) -> { action, params? } | null`，当场算命中并解析目标动作与参数；`target` 由素材命中检测或按钮自带。
- **命中检测归素材**：画布上点到什么节点 / 卡片由素材给出 `target`；按钮是另一种带目标的入口，两者触发后解析成同一个动作调用。
- **无绑定则无交互**：例如线索墙若没绑定 `drag → camX / camY`，绘画区和剪辑区预览里就不应能拖墙；绑定了才出现这个操作能力。

### 7.3 连续动作包装：`t` 的表达式 + 自动落帧

**包装对象是一段关于时间的表达式**，`from → to` 只是最简特例 `mix(from, to, ease(t))`：

```
value(t) -> { focusX, focusY, focusZ, zoom, ringMix, dimMix, hudAlpha }
```

- `t` 是归一化动作进度（平台可同时给 `localT / dur`）；表达式签名 `expr(t, base, params)`（无参动作 `params` 为空对象）：只依赖 `t`、解析后的参数和起始值，不读系统时间、不用未固定种子的随机、不靠帧间隔累加。动作可声明 `params?: ActionParamSpec[]`（`choice / number / text`，带默认值 / 范围 / 选项），平台解析校验后随动作块落 `params`；只含一个选项的 choice 不追加到 label，多选项 choice 用 `actionLabelWithParams` 追加选项名（如「聚焦节点 · LLM 应用」）。
- 离散状态由动作块参数承载：`evaluateInstanceState(instance, localT)` 取 `localT` 之前最近一个带 `params` 的动作块作为边界状态（无参动作不改变状态），随 `evaluateCoreInstance(...).state` 传入 `draw` 的 `ctx.state`。
- 表达式输出多条已声明连续属性在 `t` 时刻的值；包装只描述“这段时间怎么变”，不负责排时间轴。
- 平台按项目帧率（或选定采样步长）调用表达式，**自动落帧**到对应属性轨道；播放、擦洗、导出只读落好的帧 / 关键帧，不再依赖表达式运行。
- 包装实例保存两部分：**来源**（表达式 / 模板、参数、`dur`、可选触发）与**落帧结果**（各属性轨道的帧 / 关键帧）。通道未手动编辑时跟随来源：改参数、改 `dur` 会重新落帧；某条通道被手动改过之后转为手动轨道，其他通道仍可跟随模板。
- `dur` 只改变时间轴横轴映射：轨迹形状、终点不变，拉长即减速、缩短即加速；锁定（如必须 2s）锁的是动作实例的 `dur`。

**变化曲线就是连续的分段函数。** 落帧后的每条属性轨道是一串节点 \((t_i, v_i)\)，段间用线性 / 缓动 / 贝塞尔插值：

\[
v(t)=\operatorname{seg}_i\!\left(v_i,\ v_{i+1},\ \frac{t-t_i}{t_{i+1}-t_i}\right),\qquad t\in[t_i,t_{i+1}]
\]

- 相邻两段在节点处共用端点值，所以曲线连续、不跳变；默认保证 C0，需要更顺再对齐切线做 C1。
- 逐帧扣 = 每帧一个节点、段间线性插值，得到连续分段折线；稀疏关键帧 = 少节点 + 缓动段。两者同属一套曲线模型，先支持逐帧扣，再按需要做简化 / 重采样。
- 离散切换不塞进连续曲线：`sel`、显隐、`hold` 属于边界状态，到点切换；要柔和过渡就用 `mix / alpha` 连续通道。

### 7.4 自动落帧：有轨自动写帧，无轨改静态

- 属性没有动画轨道时：在剪辑区属性面板改数值 / 拖拽也**直接在当前播放头自动写关键帧**（首帧若不在 0 刻度，同时补 t=0 锚点，锚点值取实例当前值或素材声明的默认值），不靠改静态基础值造成后续跳变；`props` 静态值继续作为没有轨道时的求值底值。
- 属性已有轨道时：在某个播放头改动（拖拽、滑条、拖骨），平台**在当前时间自动写 / 更新一个关键帧**，前后由连续分段函数插值接上，画面不跳变。
- 固定播放头下的一次拖拽只反复更新当前时间这同一个节点；要边播边录再另开录制模式，不把鼠标移动变成一串散帧。
- 触发动作时**立刻落帧**：事件在剪辑区触发后，动作必须是时间轴上的真实数据，平台当场把通道落成关键帧（姿态包装落成对应骨通道的姿态关键帧），同时显示动作块。落完就是普通关键帧，可展开改、可移动、可删除；最终成片按时间轴播放，不依赖观看者再点一次。

### 7.5 动作包装谁定义

| 来源 | 谁写 | 用户能改什么 | 例子 |
| --- | --- | --- | --- |
| **平台通用包装** | 平台 / 用户在前端选属性，填 `from → to`、`dur`、缓动 | 可改参数和帧 | 临时给 `yaw` 做一段旋转 |
| **素材 / 绘画区固有动作** | 素材作者在契约里写表达式与固有触发器 | 表达式不可改；只能选 `target`、按契约允许调 `dur` / 锁 | 线索墙 `focusCard(target)`、信念之网 `select(target)` |
| **用户自定义包装** | 前端用户扣出来再命名打包 | 内部帧可展开改、可复用、可绑触发 | 姿态里扣一段「挥手」 |

- 固有动作声明在素材契约里，包括参数、默认 `dur`、是否可调 / 可锁、可选触发绑定；在绘画区对普通使用者只读可播。
- 用户自定义包装与固有动作并列出现在动作分区，属于可编辑动作；**自定义包装先在绘画区制作、命名并保存进动作库**，剪辑区直接列出来用，不把复杂的属性曲线编辑塞进剪辑区小面板。
- 动作模板属于素材 / 工程定义可复用；时间轴 / 触发产生的动作实例保存解析后的具体参数和落帧轨道。

**场景样例：**

- **信念之网**：公开属性 `yaw / pitch / zoom`；拖拽绑 `yaw / pitch`，滚轮绑 `zoom`；点击节点命中后触发 `select(nodeId)`，点空触发 `clear`。`sel` 留在内部或做动作参数，不做平滑通道。星点闪烁、无选中慢速自转归氛围动画，用固定种子与独立时间，不能和 `yaw` 动作通道抢写同一属性。
- **线索墙**：公开属性 `camX / camY / zoom`；拖拽绑 `camX / camY`，滚轮绑 `zoom`；点击卡片命中后触发 `focusCard(cardId)`，点空触发 `clear`。卡片高亮、邻居提亮、红线加粗、镜头移动都属于 `focusCard` 内部通道。

### 7.6 姿态动作包装（后置样例）

姿态包装放在整条链路最后做：先把属性 / 事件契约、绘画区预览与自定义包装、剪辑区消费动作跑通，再把同一套包装机制接到姿态关键帧上。现状姿态是拖着看效果；包装把它补成可复用动作：

- 一个姿态包装 = **一组受影响的骨骼角度通道 + 一段时间 + 提前扣好的姿态帧**；只包含参与动作的骨通道，落帧时不影响其他骨。
- 用户口子（首版）：姿态面板里在不同时间点摆姿势并落帧 → 选中这一段姿态关键帧 → 「包装为动作」命名（如「挥手」）、设默认时长 → 可选绑固有触发（如点击实例 / 带目标按钮）。
- 剪辑区触发时，以当前播放头为起点，把包装里的姿态帧按 `播放头 + 帧偏移` 写入对应骨轨道，时间轴出现动作块并立即落帧；之后与普通姿态关键帧一样编辑。
- 覆盖规则：落帧范围内包装涉及的骨通道以新帧为准，无关骨和其他通道不动；同一时刻重复触发覆盖同位置帧。
- 首版默认折叠为动作块（名称、时长、触发来源），**不外显内部扣了多少帧**；点开可看骨通道与姿态帧，帧数 / 采样密度以后放详情即可。

### 7.7 绘画区：实例预览、自定义包装与动作分区

补齐属性、事件、包装契约后，**绘画区先于剪辑区打通程序化 / 场景式实例的预览**，并成为属性调节、事件测试、自定义包装的主场；剪辑区面板区域小，首版只做属性面板调属性并落帧、以及直接使用现成动作。这样分工更省，不代表剪辑区不能做鼠标事件——绑定契约本身通用，后续需要时同一份 `bindings` 可以直接在剪辑区启用。

**绘画区职责（先行）：**

- **预览显示**：场景式实例在自己的预览舞台里画出来，不依赖剪辑时间轴；
- **属性面板**：按声明显示公开属性的滑条 / 控件；只有已绑定的拖拽、滚轮、点击才产生交互；
- **动作分区**：列出素材固有动作 + 用户自定义动作；
- **自定义包装**：用户可以在绘画区把一段属性变化扣 / 定义出来，命名打包成动作并保存为可复用模板；**程序化实例的自定义包装先做，姿态扣帧后置**；
- **试播**：点动作分区的播放 = 以当前预览状态为起始值，用预览时钟按 `t` 跑一遍表达式，跑完停在终态；**不写时间轴、不落帧**；
- 做包装时可顺带绑触发、设默认 `dur`、是否可调 / 可锁，并立即在预览里看效果。

```
属性
  yaw / pitch / zoom      声明生成的滑条；只对已绑定事件开放交互

动作
  固有：聚焦卡片 target[…▼] [播放]       表达式只读
  固有：回到全览           [播放]
  自定义：拉近到节点        [播放] [编辑包装]   用户打包，可展开改帧
```

**剪辑区职责（后行，首版轻量）：**

- **首版只做属性面板调属性 + 自动落帧**：实例引入剪辑区后，属性面板列出公开属性，调值在已有轨道上自动落帧；动作分区直接列出素材固有动作与绘画区打包好的自定义动作；
- 在剪辑区点动作或触发按钮：生成动作实例并在当前播放头**立即落帧**；可整体移动动作块、调契约允许的 `dur`、锁定时长；
- 剪辑区画布上的鼠标事件（拖拽旋转、点节点选目标等）首版先少做或不接，复杂交互留在绘画区测试；它们没有被否定，后续有需要再按同一份事件绑定在剪辑区启用；
- 剪辑区不承担复杂的属性曲线 / 自定义包装编辑；要改包装定义就回绘画区改模板，再回剪辑区直接使用；已落下的关键帧仍可在时间轴上展开做简单编辑；
- 两区共用同一份连续分段曲线与渲染路径，绘画区试播和剪辑区落帧的区别只在预览时钟与时间轴时钟。

几何素材在绘画台画完后自动接基础关键帧与姿态；场景式程序化实例在绘画区预览、试动作、做自定义包装，进剪辑区沿用同一份契约。两条前置流水线在这一点上统一。

---

## K8 · 开发边界与路线

**顺序建议：**

1. **术语统一（文档层）**：素材 / 实例 / 程序化实例 / 图层 / 视窗型表现 / 共享 3D 舞台；几何素材归入“有绘画前置流水线、自动接上姿态操作面的程序化实例”，代码里 `engine` 字段暂不改名。
2. **属性与事件绑定契约**：声明连续属性（含内部属性）、事件绑定（`drag / wheel / click / 带目标按钮`）与触发入口；立住“无绑定则无交互”。先在线索墙 / 信念之网这类场景式实例上验证属性面板与拖拽 / 点击。
3. **绘画区程序化实例预览与动作分区（先打通）**：场景式实例可在绘画区显示；属性面板可调；仅绑定事件产生拖拽 / 滚轮 / 点击；动作分区试播固有动作，不写时间轴、不落帧。这一步先于剪辑区引入。
4. **绘画区自定义动作包装（先做程序化实例）**：用户在绘画区把属性一段变化扣 / 定义出来，命名打包成可复用动作；支持 `t` 表达式或关键帧、试播、设默认 `dur` / 可调 / 可锁、可选绑触发；打包结果保存进动作库。
5. **剪辑区首版：属性面板调属性落帧 + 直接消费动作**：实例引入 clip 后，属性面板可调公开属性并在已有轨道上自动落帧；动作分区直接列出素材固有动作和绘画区打包好的自定义动作，点击动作或触发按钮即在当前播放头生成动作块并立刻落帧；支持移动动作块、调允许的 `dur`、锁时长；实现连续分段曲线求值与有轨自动写帧。剪辑区画布鼠标事件首版先不接（后续按同一 `bindings` 启用），复杂属性曲线 / 自定义包装编辑也留在绘画区。
6. **姿态动作包装（后置，最后做）**：前五步跑通后，再把同一套包装机制接到姿态关键帧：姿态面板扣若干帧 → 包装为「挥手」→ 绑固有触发 → 剪辑区触发落姿态关键帧；验证只影响参与骨通道、帧内可编辑。
7. **先验证「无几何、无视窗」反例**：用现有 `code` 素材或一个最小 SVG 解释器，确认没有 fig 几何、没有视窗的实例也能加入 clip、打基础关键帧、被选中/聚焦、透明叠加、导出。
8. **补平台默认 draw 试点**：在声明式字段模型上提供默认 `draw`，验证素材不写 `draw` 也能渲染，并能读取内部时长、列出活动/静息项、逐项手调/复位；现有自绘 `code.js` 一律不动，`ctx.time` 行为不变。
9. **验证视窗型表现契约**：在现有 `code` 素材/新解释器里验证“默认视口 + 透明 RGBA + 可视包围盒 + 每帧重渲染”四项，先让一个透明 3D 物体叠在现有 2D 场景上通过导出验收。
10. **三维绘画台接入**：三维绘画台作为前置流水线，把产物和默认视口写进工程 `prototypes/`；剪辑区只把它当普通工程原型加入。
11. **共享 3D 舞台（按需）**：只有出现跨图层遮挡/绕物体运镜/投影锚点的真实需求才立项，不提前做。

**本期不做：**

- 不迁移现有自绘素材，不加 `static / animated` 强制声明，不加缺失契约警告，不冻结 `ctx.time`；
- 不把 2D 素材全部改成视窗型/3D 平面（会破坏文字清晰度、笔画编辑和屏幕空间字幕）；
- 不要求所有实例都有视窗或几何；
- 不往 clip 合成层塞全局深度缓冲/3D 场景图；
- 不把 3D 资产烘焙成固定位图；
- 不把绘画台网格、坐标轴、工作区底色带进素材；
- 不为了 3D 单独复制一套播放器或导出路径；
- 不硬编码场景画布手势：没绑定的事件不产生交互；
- 不给普通使用者开放固有动作表达式的编辑；固有动作只触发、选目标、按契约调允许的参数；
- 不在剪辑区做完整的属性曲线 / 自定义包装编辑器；剪辑区画布鼠标事件首版不接（后续可按同一事件绑定启用）：剪辑区首版只做属性面板调属性并落帧、直接消费现成动作与轻量微调；
- 不做触发后不落帧的悬空动作，也不在属性已有轨道时改基础值造成跳变；
- 不把动作包装做成第二套时间轴或第二套曲线求值，复用连续分段曲线与现有 keyframe 播放链；
- 首版不做实时录制扣帧，不急着外显内部扣帧数 / 采样密度。

**验收锚点（后续实现时用，按落地顺序）：**

- 绘画区预览：信念之网/线索墙类实例能显示；属性面板可调；未绑定拖动时不可拖动，绑定后拖拽写属性；点击命中或带目标按钮触发对应动作包装；动作分区点播放只试播、不写时间轴；
- 绘画区自定义包装：能把一段属性变化命名打包并保存；在动作分区可再次试播、可展开改帧；重新进入实例/工程后仍可使用；
- 剪辑区首版：实例加入 clip 后，属性面板改公开属性会在已有轨道上自动落帧；固有动作和绘画区自定义动作直接出现在动作分区，点动作/按钮触发后立刻在播放头落帧并出现动作块；把 `dur` 拉长、缩到更短或锁成 2s，跳到任意时间画面一致；画布拖拽/点击不要求首版在剪辑区生效（后续按同一 `bindings` 接入）；
- 绘画区预览：信念之网/线索墙类实例能显示；线索墙 `drag` 绑定到 `camX/camY` 后才可拖动，`click` 卡片触发 `focusCard(cardId)`；
- 姿态「挥手」（后置验收）：从姿态帧打包后，触发只给参与骨写姿态关键帧，无关骨不动；动作块展开可逐帧改；
- 现有自绘 `code.js` 素材零改动照常播放，`ctx.time` 行为与现在一致；
- 平台默认 draw 素材：不写 `draw` 能渲染；编辑器能看到内部时长、在动/静息项，能逐项手调/复位；
- 无几何、无视窗的 SVG 实例：能加入 clip、打基础关键帧、被选中/聚焦、透明叠加、导出正常；
- 透明视窗型 3D 实例叠在 2D 教室背景上：空白处能看见下层，边缘无黑白描边；
- 剪辑镜头推近 3D 视窗：画面按当前分辨率重渲染、不发糊；
- 选中/聚焦 3D 实例：框落在可视物体上，不是整张透明视口；
- 导出单 HTML：`file://` 直开、零外部请求、0 报错，且与编辑区同一解释器。

---

## K9 · 未决

| 事项 | 待定 |
| --- | --- |
| 通用属性轨道落在 ClipCore 哪里 | 属性当前值与自动落帧轨道放在实例哪个字段、如何迁移（文中 `propertyValues / propTracks` 只是方向命名）；姿态轨道继续走现有 poses |
| 自动落帧的采样粒度与简化 | 先按项目帧率逐帧扣，还是先存表达式 + 稀疏关键帧；何时做重采样/简化、是否保留原表达式可重烘 |
| `dur` / 锁定的权限分级 | 哪些固有动作允许使用者调 `dur`、锁定值在素材契约还是动作实例上；锁定是否只锁时长不锁位移 |
| 用户自定义包装的复用范围 | 自定义包装先在绘画区制作、剪辑区引用；存成素材级、工程级还是实例级待定；打包交互（选段、命名、预览）与实时录制何时做（姿态「挥手」最后接） |
| 表达式能力边界 | 只允许内置模板/JS 函数，还是开放自定义表达式脚本；确定性与安全限制如何校验 |
| 触发器冲突规则 | 同一通道多动作重叠/覆盖、重复触发、中断与暂停、目标类型和按钮绑定格式 |
| 剪辑区画布鼠标事件何时启用 | 首版只做属性面板调属性落帧与动作消费；后续按同一份 `bindings` 分事件启用（`drag/wheel` 还是 `click` 命中优先）再定 |
| 氛围动画与动作通道隔离 | 星闪、慢速自转等由时间轴确定性时间驱动还是独立开关；如何避免和显式属性通道抢写 |
| 平台默认 draw 的声明模型边界 | 首批支持哪些节点/原语（形状、路径、文本、图片、3D 视窗等），以及时间轴轨道的字段形状；不宜一开始做成通用编程语言 |
| SVG 实例落在哪 | 走 `engine: 'code'` 的一个渲染约定，还是新增独立 SVG 解释器；等真实 SVG 素材需求再定 |
| 3D 解释器实现 | WebGL/three 渲染到离屏 RGBA 再贴 2D 画布，还是继续用软件投影 `raster.path` 画；前者通用，后者更易保确定性与零依赖导出，可先软件投影试点 |
| 默认视口是否可被实例覆盖 | 建议要（`viewportOverride`），但等第一个真实 3D 教学素材的需求再定字段 |
| 阴影/接地阴影归属 | 素材自带的 shadow catcher 还是剪辑区统一提供“地面阴影”参数；建议先在素材内部解决 |
| 环境贴图与导出自包含 | 环境贴图会增大单 HTML；需要定体积上限与内联策略 |
| 共享 3D 舞台触发条件 | 只在“跨层遮挡 / 绕物体运镜 / 2D 标注跟随 3D 锚点”三者之一真实出现时再立 arch，不预先设计 |

---

## K10 · 小试点落地记录（2026-12-22 · `cube-pilot`）

为验证“连续属性 ↔ 事件绑定 → 连续动作包装 → 平台烘焙自动落帧”闭环，在 `projects/proc-cube/prototypes/cube-pilot/` 新增试验素材（不改现有 `cube3d`，不搬 bookreader 线索墙）。

**已落契约（先落 schema 与运行时）**

- `ClipInstance` 新增可选 `props`（静态属性当前值）与 `propTracks`（连续属性轨道，`t` 为相对存在起点的局部秒，走 `checkTrack`，不得超 `existence.dur`）；`runtime/core-eval.ts::evaluateInstanceProps` 以静态 `props` 为底、`propTracks` 线性采样并 round4。
- `engine:'code'` 素材导出契约：`properties / bindings / actions`（可空）+ `spec / measure / draw / inspect`；`draw` 的 ctx 为 `{ time, props }`。加载期由 `runtime/interpreters/code-controls.ts` 校验：属性 default 必填、范围合法、单位限 `px/deg/%/s`；drag 只能绑定连续可写属性且 scale≠0；click 必须带合法 action id；动作 `writes` 非空且只能是已声明连续属性、`dur>0`、不接受未知字段。旧 `code.js` 只写 `spec / draw / measure / inspect` 仍合法（`cube3d` 零改动）。
- `runtime/action-wrap.ts`：`resolvePropertyDefaults / clampPropertyValue / applyDragBinding / evalAction / bakeAction / sampleActionTracks`；烘焙步数 `max(1, round(dur×fps))`，采 `steps+1` 帧（含首尾），每帧 `t/value` round4，默认线性；未写属性回落底值。
- `host/app/core-prop-edit.ts`：`writeCorePropKey`（当前局部时刻写属性键，首次非零时刻补 t=0 锚点；实例无 `props` 时必须由调用方传素材默认值）、`bakeCoreAction`（从播放头以当前求值属性为起点烘焙，铺到 `[localT, localT+dur]`，覆盖区间内旧键、保留区间外旧键，超出存在区间抛 `CoreEditError`）、`actionFrameCount`。

**已接 UI（浏览器手测通过）**

- 绘画区：选中 `code` 素材显示 `PaintCodeStage` 预览 + `PaintCodeDock`（属性输入、动作播放/时长/帧数/进度、复位；仅按 `bindings` 响应拖动与点击）。试播由 rAF 采样已烘焙轨道，结束时停在终态；时长 / 属性只在会话态试验，不写盘。
- 剪辑区：右栏 `ProcSection` 列出公开连续属性（`ci-prop-<id>` / `ci-prop-keys-<id>`）；动作区由 `ProcActions.tsx` 渲染为横排动作按钮（`ci-action-tab-<id>`，默认未选中），点击后在下方级联出表单（`ci-action-row-<id>`：`ci-action-dur-<id>` / `ci-action-param-<action>-<param>` / `ci-action-lock-<id>` / `ci-action-bake-<id>`），从播放头加动作写整组属性键并落起止全状态帧。改属性在播放头自动落 `propTracks`。旧 `inspect` 字段继续走 `ProcFields`（`ci-proc-legacy`），`cube3d` 面板不变。`host/clip/clip-draw.ts` 按实例当前 `props` 调 `draw`，成片/导出链路自然带上。
- 试点验收：`cube-pilot` 声明 `yaw / pitch` + `drag self` + `click self -> turn`；2s@30fps 烘焙为 61 帧（末尾 `pitch` 回到 26），改 4s 为 121 帧；剪辑区播放头 1s 改 `yaw=60` 写 `{t:0,v:0},{t:1,v:60}`，再从 0.5s 烘焙后 `yaw` 区间内替换为烘焙键、区间外旧键保留。

**本轮按试点边界未做**

- 带目标按钮与节点级命中、多动作重叠/打断/锁定权限、贝塞尔与 C1 重采样、姿态动作包装、剪辑区画布鼠标事件（`bindings` 契约通用，后续可直接接入）、morph 转场对 `props` 的插值。
- 剪辑区动作烘焙在 K10 当时只落属性关键帧、暂不在时间轴生成独立动作块（该缺口已在同日 K12 补上）；动作面板里的 `dur` 是本次烘焙时长（会话态），不写回 `code.js` 默认 `dur`；锁定动作禁用 `dur` 输入。

---

## K11 · 绘画区自定义动作包装首版（2026-12-22）

按 K8 第 4 步先做程序化实例的用户自定义包装：把「一段属性变化」命名保存到素材级动作库，绘画区可试播 / 编辑 / 删除，剪辑区动作区自动出现并可直接烘焙落 `propTracks`；不改 `code.js`、不新增文件类型、不搬线索墙、不碰姿态包装。

**存储与 schema**

- `proto.json` 新增可选 `customActions: CustomActionDef[]`（缺省 `[]`），仅 `engine:'code'` 分支接纳；形状 `{ id, label, dur, lockDur, easing:'linear'|'inOut', tracks:[{ prop, from, to }] }`。`CustomActionSchema`（`contract/schema/custom-actions.ts`）校验 `tracks` 非空、属性不重复、id 不重复、`dur>0`、有限数、strict 拒多余键；`contract/schema/index.ts` 转发。
- 保存走现有 `proto.json` 写盘 / 撤销 / 复制改名 / `/scene` 读取 / 单 HTML 导出链路，零新路由。

**运行时**

- `runtime/interpreters/code-controls.ts::assertCustomActions` 把 `customActions` 编译成与固有动作同形的 `ActionWrap`，在 `createCode` 中追加到 `material.actions` 之后；语义固定为 `mix(from, to, ease(t))`（固定起止，不叠加 `base`），`linear: t`，`inOut: 0.5 - 0.5*cos(pi*t)`；校验引用的属性已声明且连续、id 不与固有动作或其他自定义动作重名。
- `useCodeMaterials` 的刷新签名纳入 `customActions` 序列化，所以写回 proto 后素材自动重载；`usePaintCode` 按 `root|kind` 判断，同一素材仅因元数据重载时保留当前预览属性，不把用户拖过的值打回默认。

**绘画区 UI（`host/paint/code/`）**

- `PaintCodeActions` + `PaintCodeActionEditor` + `useCodeCustomActions`：动作区固有动作只读试播；自定义动作行带「自定义 ·」标识和「编辑 / 删除」；`code-new-action` 打开内联编辑器（名称、时长、锁时长、曲线、外显可写连续属性勾选 + `from / to`，`from` 预填当前预览值，`id` 自动 `custom-N` 且避开已有动作）；保存 / 删除通过 `serialized + commitProto`（带 `base`、乐观上屏、失败回滚、撤销栈）写 `proto.json`。保存或删除后保留当前预览属性；锁定 `dur` 时禁改；试播/帧数/`dur` 预览与固有动作同一套。
- 交互 testid：`code-new-action`、`code-edit-<id>`、`code-delete-<id>`、`code-action-editor`、`code-editor-label/dur/lock/easing/save/cancel/error`、`code-track-<prop>`、`code-track-on/from/to-<prop>`。
- 旧式只含 `inspect` 的 code 素材仍显示 `code-legacy-note`，不出现空动作编辑器。

**剪辑区消费**

- `ProcActions.tsx` 的 `ProcActionsBlock` 遍历 `material.actions`，横排动作按钮自动列出合并后的自定义包装；点击按钮级联出表单（`ci-action-row-<id>` / `ci-action-bake-<id>` / `ci-action-dur-<id>` / `ci-action-lock-<id>`），添加仍走 `bakeCoreAction` 写 `propTracks`；无额外分支。

**验收（2026-12-22，`proc-cube` 浏览器手测）**

- 绘画区建「摆头」：`yaw 20→140`、1.5s、锁时长、`inOut`，`from` 预填当前 20，保存后 props 仍停在 20；试播 46 帧 @30fps，500ms 时 yaw≈52.9、终态 140；刷新仍存在；编辑为 0.5s / 线性 / `20→60` 后 16 帧；删除回到仅 1 条固有动作；全程无 console/pageerror。
- 剪辑区自动列出自定义动作；dur 改 1.5s 后 46 帧，0.5s 起烘焙得到 `yaw` 46 键（`{t:0.5,v:0}` → `{t:2,v:90}`）并落盘 `propTracks`。

**首版边界**

- 仅固定 `from → to` + 线性 / 平滑两档；不做表达式编辑器、实时录制、任意多关键帧 / 贝塞尔；不自动绑定 `click` 触发、不改 `bindings`；姿态动作包装与线索墙迁移仍后置；剪辑区画布鼠标事件仍未接。

---

## K12 · 剪辑区动作块（关键帧分组，2026-12-22；动作端点特殊口径已由 K13 收口）

在 K11 自定义动作包装与 `bakeCoreAction` 基础上补齐时间轴动作块。**核心口径：`propTracks` 关键帧是唯一真相，`actionBlocks` 只是这组键的可视分组**——烘焙自动落帧；动作结束后保持末帧，之后任意时刻改属性只是新增普通关键帧并自然过渡；动作带排在基础 / 骨姿态带之后，写不同属性的同时动作占多条并行动作带，同属性时间重叠判互斥违规。初版曾把动作首尾端点做成带 `data-action-edge` / `useActionBlockDrag` 的独立拖拽手柄，该口径已废弃并在 K13 全部移除；当前只保留动作块 schema、分组排版与烘焙 / 互斥检查。

**仍保留的契约与拆件**

- `contract/schema/clip-action-block.ts`：`CoreActionBlockSchema` `{ id, actionId, label, at, dur, lockDur?, writes, base? }`（strict；`at`/`dur` 为相对存在起点的局部秒，`writes` 非空且不重复；`base` / `lockDur` 仅旧数据兼容，新加动作不再写，动作定义锁时长改走 `frameLocks`）；`ClipInstanceSchema` 校验 id 唯一、`at+dur <= existence.dur`，并拒绝同实例上 `writes` 有交集且时间重叠的动作块。
- `contract/prop-lanes.ts::layoutPropActionLanes(instance)`：把动作块排成并行动作带（时间重叠的块排不同带，同属性优先同带，否则首条空闲带 / 新开带；无动作块但有 `propTracks` 也返回 1 条空分组带）。每带只保留有实际值变化的属性，常量属性轨道不再抬高动作带；`segments` 把原始变化区间投影到全局相邻帧（`coreKeyTimes`）并合并连续区间，端点必落在全局关键帧菱形上；`dots` 只取落在过渡段上的动作起止帧 + 块外手动属性键（不含块内 30fps 烘焙键与无关的 base 帧）。
- `host/app/core-prop-edit.ts`：`bakeCoreAction` 从播放头按 fps 铺关键帧进 `propTracks`（区间内旧键覆盖、区间外保留），登记 / 更新同 `actionId + at` 的分组（不写 `base`），并对起止时刻补齐全状态帧；目标区间超出 `existence.dur` 时未锁自动缩到剩余可用时长（不足 `MIN_DUR=0.1s` 报错），已锁（动作定义 `action.lockDur` / 已有起止帧被 `frameLocks` 锁住）抛 `CoreEditError` 拒绝自动缩帧；动作定义 `lockDur: true` 按最终时长落帧后再用 `addFrameLock` 把起止帧写入 `frameLocks`（不再写块级 `lockDur`）；`writeCorePropKey` 首次建轨也补 `t=0` 与当前帧全状态快照。旧的 `moveCoreActionBlock / resizeCoreActionBlock` 随独立手柄一起删除；动作起止帧的移动 / 删除统一走 `host/app/frame-move.ts`。`patchCoreExistence` 仍拒绝把动作块或 `propTracks` 关键帧挤出存在区间。

---

## K13 · 统一帧模型（一帧 = 某时刻完整状态快照，2026-12-23 最终口径）

用户逐轮纠正后收口：**一帧 = 某一时刻实例的完整状态快照（基础四路 + 全部已知骨 + 全部属性）**。手动打关键帧直接记录这一时刻所有状态，不需要先选一条线；基础 / 骨姿态 / 属性共用同一套全局帧，各条线只用圆点标自己通道的对应段；**动作起止算普通帧，动作端点没有独立拖拽手柄，只能拖帧；加动作就是加帧**（烘焙动作键 + 起止帧补齐全状态快照）。

**契约与纯函数**

- `contract/core-motion.ts::coreKeyTimes(instance)`：全局帧集合 = base / bones 关键帧时刻 ∪ 每个 `actionBlock` 的 `at` 与 `at+dur` ∪ 块外手动属性键时刻（某属性被某 block 写入且键严格落在 `(at, at+dur)` 内部时隐藏；端点仍算帧）。私有 `motionKeyTimes` 只服务于 `coreActionSegments`，不会让属性帧误切 motion 线。
- `contract/motion-lanes.ts`：`baseMotionLane / boneMotionLane` 按全局帧相邻区间投影本通道求值；值变化或 `ease:'hold'` 覆盖区间才成段，`hold` 判定取覆盖该区间的键；`MotionLane` 圆点只取 `segments` 端点并集。
- `contract/prop-lanes.ts`：非动作块 owner 且值从未变化的属性轨道不占动作带；`PropActionLane.segments` 按全局帧相邻区间投影（区间内原始属性键有值变化才成段、连续区间合并），线首尾与全局菱形对齐；`dots` 单独计算 = 落在过渡段上的动作起止帧 + 块外手动属性键（块内 30fps 中间烘焙帧与无关 base 帧不画点）；动作尾段值恒定、烘焙键提前停住时，线仍延伸到动作结束全局帧，块首尾圆点齐全。
- `contract/key-marks.ts`：`GlobalKeyMark` 只剩 `{ t }`，`globalKeyMarks(instance)` 直接映射 `coreKeyTimes`；无 kind / block 特殊身份。
- 新增 `host/app/core-errors.ts`：`CoreEditError / MIN_DUR / T_EPS / round4 / finite`，切断 `core-edit ↔ core-frames` 循环依赖；`core-edit.ts` re-export `CoreEditError / MIN_DUR` 保持旧 import 兼容。
- 新增 `host/app/core-frames.ts`：`sampleInstanceState / writePoseFrame / snapshotFrame / keyIndexAt / cleanMotionOf`（导出 interface `CoreFrameSample`）。`writePoseFrame` 在任意落帧补齐全状态（base 四路 + 全部已知骨 + 全部属性），再覆盖显式给出的 pose；已有帧补缺失通道但不动未给出通道的已有键值；属性快照只补缺键、不覆盖已有值（保留动作采样值与手改值）。移帧 / 删帧拆到 `host/app/frame-move.ts`：`moveFrame` 把 from 时刻整帧（motion + props + 动作起止）搬到 to，**可以跨过其他帧**（只重排时间，其他帧留在原地）；只拒绝越界、落在已有帧同一时刻、动作起止帧互相跨过（时长 ≤ 0）、同属性动作块重叠；若 from 是动作块起止帧且不在锁帧簇里，另一端固定、按比例伸缩该 block 区间并映射块内采样键（区间里的其他手动全局帧留在原地，不被缩放带走）；若处于 `frameLocks` 连通簇，则整簇平移、簇内间隔固定；旧数据动作块 `lockDur` 由 `migrateActionLocks` 折成 `frameLocks`；非动作块的属性键同步移动；旧数据动作端点若本来没有 motion 键，不额外合成 motion 键。`removeFrame` 删 t 上所有 motion / prop 键；若 t 是动作起止帧则连带删该 actionBlock 及区间内写入属性键，另一端 motion 帧若存在则保留为普通帧；涉及被删时刻的 `frameLocks` 同步清理。
- `host/app/core-edit.ts`：`writeCorePoseKey / moveCorePoseKey / removeCorePoseKey` 分别委托 `writePoseFrame / moveFrame / removeFrame`，旧 `upsertKey / TrackKey` helper 删除；`setCoreKeyEase` 仍只改 motion 键。

**时间轴 UI**

- `ClipKeyMarks.tsx`：全局关键帧行所有菱形统一为同一种 `<span class="clip-tl-key" data-drag="key" data-key-t=...>`，可点选、可拖动；无 `data-action-edge`、无 `data-testid="clip-action-key-start|end"`、无 `clip-tl-prop-key-free`、无动作特殊按钮。锁帧的双端菱形加 `.locked` 金环与 `data-key-locked="1"`，全局帧行画金色虚线 `.clip-tl-frame-lock` 并带「锁」标签。
- `ClipBlock.tsx` / `ClipTimeline.tsx`：`PropActionGroup` 去掉 pointerdown，动作带只做视觉分组；`ClipTimeline` 不再挂 `useActionBlockDrag`；`host/clip/useActionBlockDrag.ts` 已删除。`useClipFrameSelection` 维护 `selectedKey / selectedKeys`（Ctrl/Meta 点选最多两帧），工具栏 `ClipFrameLockButton` 调 `toggleFrameLock`；`ClipTimeline.onNotify` 把拖帧 / 音频错误交给 `ClipShell` 的 `useClipToast`，右下 `ClipToast` 显眼提示（无 `onNotify` 回落 `clip-tl-hint`）。
- `clip.css`：`.clip-tl-prop-action` 设 `pointer-events: none`；删除旧 prop-key-free / action-dragging / lock-dur edge 样式；基础 / 姿态 / 属性线与圆点沿用同一套深色时间轴语言；新增 `.clip-tl-lock`、`.clip-tl-key.locked`、`.clip-tl-frame-lock` / `-tag`、`.clip-toast`（右下 fixed）样式；旧 `.ci-proc-action` 动作行样式已由 K14.2 的 `.ci-actions-head` / `.ci-action-tabs` / `.ci-action-form` 级联表单样式取代。

**测试与验收（2026-12-23）**

- 单测：`tests/unit/key-marks.test.ts` 断言无 kind 的全局帧时间；`tests/unit/motion-lanes.test.ts` 断言全局帧投影与 hold 段；`tests/unit/prop-lanes.test.ts` 断言常量属性带过滤与端点；`tests/unit/core-prop-edit.test.ts` 断言全状态快照使 pitch / yaw 为 33 键（31 烘焙采样 + 起止 2 帧全状态快照），并删掉旧块拖移 API 用例；新增 `tests/host/core-frames.test.ts`（10 tests）覆盖全局帧集合、新帧补全状态、拖动作起止帧 / 锁时长 / 越界拒绝、删普通帧、删起止帧连带删块并保留另一端帧、快照不改变运行时求值。全量 `npm run check`：169 files / 1343 tests（EXIT=0）。
- 浏览器（临时 `_frame-check` 副本 + 5175 writer，Playwright 校验）：`proc-cube` 副本 6 颗全局菱形全部为 `.clip-tl-key`（0 个动作端点按钮 / 0 个 prop-free / 0 个轨道内菱形），动作起点 0.9505 菱形可点选成 `.on`；拖起点帧右移后 `at 0.9505→1.108, dur 1→0.8425`、终点 1.9505 不动、yaw 块内键按比例映射；再拖基础帧 0.791→0.886，动作块与属性键不动；落盘一致、0 pageerror / console error（截图 `70_unified_frames_proc.png` / `71_action_start_dragged_as_frame.png`）。临时工程与 5175 writer 验收后清理，`projects/proc-cube` 未写盘改动。

**边界**

- 动作起止帧拖动 = 另一端固定、伸缩区间；动作定义 `lockDur` 在加动作后折成 `frameLocks` 起止锁，拖动整段平移、时长不变（与手动锁帧同一套）。
- 删除动作起止帧 = 删除该动作块及区间键并保留另一端普通帧。
- 动作带内部中间 30fps 烘焙键保留为真实数据（求值使用），但视觉不画点、不作为独立选中目标；如后续需要单独编辑中间键，走展开视图而不恢复特殊端点手柄。
- `projects/proc-cube` 用户现场仍保留旧版动作端点无 motion 键的数据兼容行为（`moveFrame` 不主动合成 motion 键）。

---

## K13.1 · 锁帧 / 自动缩帧 / 右下操作提示（2026-12-23）

用户补充口径：动作入口不再叫「烘焙」，统一为「从播放头加动作」；超出实例存在区间时默认自动缩帧，只有锁帧 / `lockDur` 等锁定情况才提示错误；新增用户可操作的单纯锁帧（Ctrl 点选两帧，间隔固定），动作起止帧也可先加动作再锁帧；超出 / 拖帧错误要从时间轴小格子改到右下（或顶部）显眼提示。

**数据与纯函数**

- `contract/schema/clip-frame-lock.ts` + `contract/schema/clip-core.ts`：`ClipInstance.frameLocks?: { a, b }[]`，校验 `a < b`、两端都是 `coreKeyTimes(instance)` 的帧、`b <= existence.dur`；不改变帧集合本身。
- 新增 `host/app/core-frame-locks.ts`：`isFramePairLocked / frameLockCluster / toggleFrameLock / shiftFrameLocks / removeFrameLocksAt / movedFrameSelection`（不修改入参）。同一帧可属于多条锁对，连通簇拖动时整簇按同一 `delta` 平移、簇内间隔固定。
- `host/app/frame-move.ts`：从 `core-frames.ts` 迁出 `moveFrame / removeFrame`；`moveFrame` 按 `frameLockCluster` 簇移动，簇成员一起按同一 `delta` 平移，只校验目标在 `[0, dur]` 且不叠在已有帧同一时刻（允许跨过其他帧）；动作块 `newAt/newDur` 按簇内移动的起止帧算；属性键中全局帧键跟着 move / 留在原地，只有动作内部采样键按区间比例映射；`frameLocks` 同步平移。`removeFrame` 删除后通过 `removeFrameLocksAt` 移除涉及该时刻的锁，另一端保留为普通帧。
- `host/app/core-prop-edit.ts::bakeCoreAction`：先算 `available = round4(existence.dur - start)`；溢出时若 `action.lockDur || isFramePairLocked(instance, existing.at, existing.at+existing.dur)` 抛 `动作「…」从 Xs 播 Ys 会超出实例存在区间 Zs（起止帧已锁定，不能自动缩帧）`；未锁则 `blockDur = available` 自动缩帧（`available < MIN_DUR` 抛最短时长错误），采样与起止全状态帧均使用缩短后时长；动作定义 `lockDur: true` 落帧后调用 `addFrameLock` 写 `frameLocks` 起止锁，不写块级 `lockDur`。
- 测试：新增 `tests/host/frame-locks.test.ts`（锁帧 schema/toggle、连通簇与多选、锁帧整组平移、越邻帧/越界拒绝、`lockDur` 锁住可整体平移、删锁帧一帧解除、已锁起止帧重加动作溢出拒绝）；`tests/unit/core-prop-edit.test.ts` 将溢出用例改为断言自动缩帧与 `lockDur` 拒绝。全量 `npm run check`：170 files / 1351 tests（EXIT=0）。

**UI**

- 新增 `host/clip/useClipFrameSelection.ts`：`selectedKey`（主选中 = 最后选中的帧）、`selectedKeys`（最多两帧），删除 / 切换实例后自动过滤已不存在的帧。
- 新增 `host/clip/ClipToast.tsx`：`useClipToast` + `ClipToast`，右下角 `position: fixed`，3.6s 自动消失，`info / warn`，`data-testid="clip-toast"`。`ClipShell` 持有 toast，经 `ClipTimeline.onNotify` / `ClipInspector.onNotify -> ProcSection.onNotify` 把拖帧、动作溢出等错误改为 toast（无 `onNotify` 时保留原内联提示兜底）。
- 新增 `host/clip/ClipFrameLockButton.tsx`：时间轴工具栏 `clip-lock-frames`，恰好选中两帧才可用，点击 `toggleFrameLock` 并提交 `锁帧 a–b s（间隔固定）` / `解锁帧` + info toast。`ClipTimeline` 支持 Ctrl/Meta 点菱形切换多选（不启动拖动）、拖动时同步锁帧组多选。
- `ClipKeyMarks.tsx` / `clip.css`：锁帧画金色虚线与锁形图标（10×10 金底、内嵌 8×8 内联 SVG，`currentColor`），菱形加 `.locked` 金环；旧 `ProcSection.tsx` 动作区竖排按钮/meta 排版随后已被 K14.2 的横排按钮 + 级联表单取代（未锁溢出显示「自动缩到 X.XXs」并允许点击自动缩帧，已锁统一显示「锁帧」、溢出显示「超出（已锁帧）」）。
- 浏览器验收（临时 `_lock-check` 副本 + 5175 writer，Playwright）：Ctrl 选 0.4/0.632 两帧 → 锁帧按钮 `data-locked=1`、虚线/锁标出现、toast「已锁帧」；拖 0.4 帧右移，两帧一起 `+0.12s`（0.52/0.752）间隔不变、多选跟随；解锁清空 `frameLocks`。锁动作起止帧 0.976/1.714 后拖起点，动作整段 `+0.169s` 且 `dur=0.738` 不变、yaw 块内键同步平移；已锁起止帧加 1.2s 动作报错 toast（右下 `warn`，`inline=null`）且不新增块；动作结束后 1.89s 未锁加动作自动缩到 `0.11s`；旧版拖帧越邻帧 toast「关键帧不能越过下一个关键帧…」已由 K13.2 允许跨帧取代。0 pageerror / console error，落盘一致。

---

## K13.2 · 允许跨帧 + 动作默认锁帧统一走 `frameLocks`（2026-12-23）

用户纠正两点：「我觉得可以跨帧，理论上我觉得就是把那一帧的状态向后移动而已，感觉没必要那么死板」；「关于添加的这个默认锁帧的，我说的不是先添加，判断时长，然后再用我们这个锁帧功能吗，为啥没有看到锁标志，又额外写了一套实现？」

**跨帧拖动**

- `host/app/frame-move.ts::moveFrame` 移除「不能越过前一帧 / 后一帧」限制：普通帧、动作起止帧、锁帧簇都可跨过其他帧，只把这一帧（或锁帧簇）完整状态搬到目标时刻，其他帧留在原地按时间重排。
- 仍拒绝：目标越出 `[0, existence.dur]`；目标与已有帧（簇外）同一时刻 `关键帧不能叠在已有帧上：Xs 已经有一帧（往旁边挪一点）`；同一动作起止帧互跨（时长 ≤ 0）；同属性动作块重叠。
- `mapActionProps` 区分全局帧键与动作内部采样键：被拖动 / 锁帧簇里的帧键随 move 走；其他全局帧（动作区间里的手动帧）留在原地；只有非全局帧的动作内部采样键按动作新旧区间比例映射，映射后与全局帧同刻时帧键优先去重。
- `moveFrame / removeFrame` 先执行 `migrateActionLocks`，旧数据块级 `lockDur` 不再有分支。

**动作定义 `lockDur` → 默认锁帧 = `frameLocks`**

- `host/app/core-frame-locks.ts` 新增并导出 `addFrameLock(instance, a, b)`（幂等加锁对）与 `migrateActionLocks(instance)`（旧块 `lockDur:true` → 折成对应 `frameLocks` 对并删除块字段）；`normalizeLocks` 去重。导出数仍满足 ≤8 门禁。
- `host/app/core-prop-edit.ts::bakeCoreAction`：`locked = action.lockDur || existingLocked`（`existingLocked = isFramePairLocked(instance, existing.at, existing.at + existing.dur)`）；溢出且 `locked` 抛 `动作「…」从 Xs 播 Ys 会超出实例存在区间 Zs（起止帧已锁定，不能自动缩帧）`；未锁溢出自动缩到 `available`；非溢出但已锁且最终时长变化也抛 `动作「…」起止帧已锁帧：不能改时长（先解锁帧）`。新动作块不再写 `lockDur`。落帧后 `if (action.lockDur || existingLocked) next = addFrameLock(next, start, end)`，时间轴直接显示已有锁帧虚线 / 锁形图标 / 金环。
- `host/clip/clip-doc.ts::parseClip` 读入时执行 `migrateClipLocks`（对含旧 `actionBlocks[].lockDur` 的实例调用 `migrateActionLocks`），用户现有 `projects/proc-cube` 的「111」动作刷新后即迁移为 `frameLocks:[{a:1.712,b:2.712}]`、块上无 `lockDur`。
- `host/clip/ProcSection.tsx`：`locked = action.lockDur || existingLocked`，meta 文案 `· 锁帧` / `· 超出（已锁帧）`，时长输入在默认锁或已有锁时禁用。`host/clip/ClipBlock.tsx` 动作带 `data-lock-dur` 只按 `frameLocks` 是否覆盖起止对计算，不再读块级 `lockDur`。

**测试与验收**

- 6 个目标测试文件 85 tests 通过：`tests/host/core-frames.test.ts`（跨帧、动作起点跨区间手动帧、默认 `lockDur` 折成 `frameLocks`）、`tests/host/frame-locks.test.ts`（锁帧组跨帧、撞已有帧 / 越界拒绝、旧 `lockDur` 迁移）、`tests/unit/core-prop-edit.test.ts`（溢出自动缩帧、`lockDur` 溢出拒绝、正常时生成 `frameLocks`）、`tests/host/core-edit.test.ts`、`tests/host/clip-drag.test.ts`、`tests/host/clip-beat.test.ts`；`npm run check:types` 与 `node tools/check-size.mjs` 通过。
- 浏览器实测（临时 `_frame2-check` 副本 + 5175 writer，Playwright）：旧 `proc-cube` 读入后 `frameLocks:[{a:1.712,b:2.712}]`、块无 `lockDur`，时间轴立即出现 `[data-testid="clip-frame-lock"]` 金色虚线 + 锁形图标 + 两端金环菱形，右栏动作行显示「31 帧 · 锁帧」且时长输入禁用；拖默认锁帧起点整段 `+0.2s`（`at 1.712→1.912`、`dur` 保持 1）、yaw 键同步平移、锁标仍在；把 0.447s 普通帧拖过 0.645/0.838/1.011 到 1.1s，旧帧消失、新帧保留原 x=618.73 状态、其余帧留在原地、键列表保持升序，动作块与 `frameLocks` 不受影响；落盘一致、0 pageerror / console error。验收后已清理临时副本与 5175 writer，`projects/proc-cube` 未写盘。

---

## K13.3 · 锁帧标签换成 SVG 锁图标（2026-12-23）

用户要求「把这个锁换成 svg」。`host/clip/ClipKeyMarks.tsx` 把锁帧虚线中点的 `<i class="clip-tl-frame-lock-tag">锁</i>` 换成 8×8 内联 SVG（`viewBox="0 0 10 10"`，`currentColor` 锁梁 path + 锁体 rect）；`host/clip/clip.css` 把 `.clip-tl-frame-lock-tag` 由文字标签改为 10×10 金底图标容器（`inline-flex` 居中、`top:-5px`、`line-height:0`），锁帧虚线、端点金环、`title` 提示、锁帧交互均未改。

浏览器验收（`_lock-svg-check` 副本 + 5175 writer，Playwright 2x）：`[data-testid="clip-frame-lock"]` 内 `.clip-tl-frame-lock-tag` 含 `<svg>`、无文字、10×10 CSS 盒，锁图标完整可辨，0 pageerror / console error。截图归档 `impl-clip-lock-svg-tag.png`、`impl-clip-lock-svg-tag-zoom.png`。

---

## K14 · 事件时计算绑定、带参数动作、边界状态与信念之网迁移（2026-12-23）

用户要求「把线索墙或者新年之网搬过来。验证新契约，这两个的动作包装有点特别，鼠标事件当场计算」；线索墙依赖 DOM 卡片 + Canvas 红线，先迁纯 Canvas 的信念之网（`bookreader` 的 `reader/templates/belief-net`，默认 Python 总网 22 节点 / 27 边）验证契约，线索墙后置。

### 契约与运行时（本次落地）

- **事件时计算绑定**（`contract/types.ts`、`runtime/interpreters/code-controls.ts`、`runtime/code-bindings.ts`）：
  - `BindingContext = { props, box:{x,y,w,h}, state }`；指针坐标与 `draw` 同坐标系：画布中心为原点，宽高为素材盒 `w / h`。
  - `drag`：旧静态 `props` 映射保留；新写法 `apply(event, ctx) -> 属性补丁`，与 `props` 二选一。`wheel` 只收 `apply(event, ctx) -> 补丁`（`WheelEventInput` 带 `deltaX/deltaY` 与局部坐标）。`click`：旧 `action` id 保留；新写法 `resolve(event, ctx) -> { action, params? } | null`，与 `action` 二选一。
  - `applyEventBinding` / `resolveClickBinding` 在运行时校验补丁：属性必须已声明、连续、可写、返回有限数，并用 `clampPropertyValue` 夹到属性 min/max；click resolve 返回非空 action id，params 只收 string / number(有限) / boolean。
- **带参数动作**（`runtime/action-wrap.ts`、`contract/schema/clip-action-block.ts`）：
  - `ActionWrap.params?: ActionParamSpec[]`（`choice` 带 options/default，`number` 带 min/max/step/default，`text` 带 default）；`expr(t, base, params)` 三参，`evalAction / bakeAction` 透传解析后的参数。
  - `resolveActionParams(action, raw?)` 缺省取声明默认值，只收已声明 id，按类型校验；`actionLabelWithParams` 对多选项 choice 追加选项 label（`聚焦节点 · LLM 应用`），单选项与无参动作保持原 label。
  - `CoreActionBlock.params?: Record<string, string | number | boolean>`：只保存解析后的扁平参数；`bakeCoreAction(..., defaults, params)` 仅在动作声明了 `params` 时写入 block.params；无参动作不写。
  - `evaluateInstanceState(instance, localT)`：在 `localT` 之前已开始的动作块里取起始时间最晚且带 `params` 的一条作为边界状态；无参动作不改变状态；`evaluateCoreInstance` 返回 `state`，经 `draw` 的 `ctx.state` / `CodeDrawContext.state` / `InstanceView.state` 传入渲染链。
- **绘画区**：`usePaintCodeSession` 管属性会话值与边界状态（素材切换重置）；`usePaintCodeOps` 分派 drag / wheel / click（点击 resolve 动作 + 参数 → `trigger(actionId, params)`）；`usePaintCodePlayback` 的 `trigger` 收参数并带参烘焙，进度 label 用 `actionLabelWithParams`；`PaintCodeStage` 按素材盒算 fit 与 `state`；`usePaintCodePointer` 注册非 passive `wheel` 并换算画布局部坐标；`PaintCodeActions` 用共享 `ActionParamFields`（`code-param-<action>-<param>`）。
- **剪辑区**：`ProcActions.tsx` 的 `ActionEditor` / `useActionParams(action, existing)` 同步现有块参数，点击横排动作按钮后在级联表单里显示参数控件 `ci-action-param-<action>-<param>`；`bakeCoreAction` 第 8 参 params 落盘、第 9 参 `lockRequested` 控制本次是否锁帧；`.action-param-row / .action-param-field` 改为整行「标签 nowrap + 控件占满剩余宽度（max 170px）」，修复窄栏目标标签竖排换行。

### 信念之网原型（`projects/belief-net`，工程目录被 `.gitignore` 忽略，本地可打开）

- `project.json` / `clips/intro.json` / `prototypes/belief-net/{proto.json,code.js}`；画布盒固定 1200×760（`measure` 返回居中盒），`draw` 用中心原点坐标。
- 公开属性：`yaw`（度，默认 31.5，±360）、`pitch`（度，默认 -6.9，±60）、`zoom`（默认 1，0.6–1.9）；内部属性：`focusX/Y/Z`、`focusMix`（0–1）。
- 动作：`select`（label「聚焦节点」，dur 1.1，参数 `target` 22 个节点 choice，写 focus 三轴 + zoom + focusMix，加动作用 easeInOut 推到目标节点并放大到 `max(base.zoom,1.55)`）；`clear`（label「回到全览」，dur 0.9，无参，focus 三轴归 0、zoom 回 1、focusMix 回 0；无参不覆盖边界状态，draw 用 focusMix 淡出聚焦）。
- 绑定：drag 当场算 `yaw += dx * 0.3438`、`pitch = clamp(... + dy * 0.2292, ±60)`；wheel 当场算 `zoom = clamp(zoom * exp(-deltaY * 0.0012), 0.6, 1.9)`；click 用与 draw 同一套投影 `pickNode` 命中最近最前节点，命中 `resolve` 返回 `{action:'select', params:{target}}`，空白返回 `{action:'clear'}`。
- 视觉：深色 `#070a10` + 分层同心圆近似双色光晕 + 84 颗确定性星点；节点扁平色 + 半透明外圈近似原版径向光晕；邻居按 Fibonacci 球壳环分布（半径 0.95、y 压扁 0.85）并在 `focusMix` 中插值；边 / 节点 / 标签按聚焦混合变暗与高亮，标签做节点盒与已放标签碰撞避让（无空位时退到重叠少的位置，不隐藏）；左上标题、左下簇图例、右下操作提示为场景内细字；数据里 `llm` 与 `python` 重叠的 pos 修正为 `[0.42,0.56,-0.72]`。
- 与线索墙差异：线索墙是 DOM 纸型卡片 + Canvas 红线，缩放/拖动依赖 DOM 布局与图片卡片，待后续再迁；本轮未改 `E:\github\anim`。

### 验证

- `npm run check`：171 files / 1360 tests 通过（`check:types`、`check-layers`、`check-size`、`check-migrate`、`vitest run` 全绿）；新增 `tests/unit/code-bindings-params.test.ts` 6 条覆盖计算绑定、参数解析 / label、带参烘焙与边界状态；`tests/unit/code-engine.test.ts` / `proc-material.test.ts` 更新新契约断言。
- 浏览器（`projects/belief-net` + 5175 writer，Playwright 2x）：
  - 绘画区：初始 31.5/-6.9/1；拖 80/40px → yaw 59.004、pitch 2.268；滚轮 → zoom 1.197；点画布中心选中 Python（进度条 + `播放中 · 聚焦节点 · Python`，缩放 1.55，1.1s 后聚焦环展开）；点空白触发 clear 回全览；面板选 LLM 播放 → 聚焦 LLM 应用；0 pageerror / console error。
  - 剪辑区：CLIPLAB seek 1.0s 选 LLM 加 `select`，落 `params:{target:'llm'}`、label「聚焦节点 · LLM 应用」、5 条属性轨；4.0s 加 `clear` 无 params；刷新后 2.5s 仍聚焦 LLM、5.5s 回全览；右栏参数行标签单行、下拉显示 `llm`，0 报错。
  - 截图归档：`assets/impl-belief-net-paint.png`、`impl-belief-net-focus-llm.png`、`impl-belief-net-clip-param.png`（`user-style-preferences`）。

### 剪辑区动作区横排按钮 + 级联表单（K14.2，2026-12-23）

- **布局**：右栏动作区改为「动作区」标题 + 底部分隔线 + 一排等宽动作按钮（`.ci-action-tabs` / `ci-action-tab-<id>`，只显示动作 label，默认不选中），点击某个动作后在下方级联出 `.ci-action-form` 卡片：第一行 `时长 [46px] s` 与参数（如 `目标 [下拉]`）同一行，第二行 `锁定关键帧` checkbox（`ci-action-lock-<id>`），第三行左侧 meta（`N 帧` / `· 锁帧` / `超出…`）、右侧「添加」按钮（`ci-action-bake-<id>`）。替换旧的竖排「加动作 · <label>」大按钮；`ProcSection.tsx` 只保留属性区和组装，动作组件拆到 `host/clip/ProcActions.tsx`。
- **锁定关键帧语义**：`bakeCoreAction(input, instanceId, action, localT, fps, dur, defaults?, params?, lockRequested?)` 新增第 9 参；`locked = action.lockDur || existingLocked || lockRequested === true`，用于溢出判断（已锁则拒绝自动缩帧并提示）与落帧后 `addFrameLock(start,end)`。勾选框状态：`forcedLock = action.lockDur || existingLocked` 时默认勾选且禁用 checkbox 与时长输入；否则用户可勾选，勾选即本次添加请求写 `frameLocks`。同一套 `addFrameLock`，不新增块级 `lockDur` 或第二套锁实现。
- **验收**：`node tools/check-size.mjs`、`tsc --noEmit` 通过；Playwright（临时 `_actionform_check` 副本 + 5174 writer，1440×900 2x）：初始两个横排按钮同 y、无表单；点「聚焦节点」级联表单出现，时长输入 1.1 / 目标同步 `llm` 同 y 居中；勾「锁定关键帧」→ 添加 → 盘上 `frameLocks:[{a:1,b:2.1}]`、checkbox 变 checked+disabled、时长禁用、meta「34 帧 · 锁帧」；切「回到全览」表单切到无参、时长 0.9、默认未锁；0 console/page error。`tests/unit/core-prop-edit.test.ts` 新增 `lockRequested` 用例；全量 `npm run check` 171 files / 1361 tests 通过（EXIT=0）。
- **样式归档**：`user-style-preferences` §1.6.49；截图 `assets/ref-clip-action-tabs-old.png`、`impl-clip-action-tabs.png`、`impl-clip-action-form-select.png`、`impl-clip-action-form-locked.png`、`impl-clip-action-form-clear.png`。

### 绘画区程序化实例 dock 拆分 + 专用顶部按钮组 + X 位移（K14.3，2026-12-23）

- **dock 注册**：`dock-layout.ts` 增加 `code-base` / `code-actions` / `code-hints`，导出 `CODE_DOCK_MENU` 与 `CODE_DOCK_IDS`；`dockAvailable` 放行三个 id；`dockEventStateOf` 增加 `codeKind`（`proto.engine === 'code'` 时取 `proto.kind`），`applyDocks` 在 `codeKind !== null` 时关闭 `shape/selection/edit/rig`，`useDockEvents` 对首次进入或切换的 code kind 自动打开三张 dock，之后尊重用户关闭。`PaintCodeDock.tsx` 返回 `DockFrame(code-base 基础属性)`、`DockFrame(code-actions 动作)`、`DockFrame(code-hints 操作提示)`；动作与提示仅在 `material !== null && !legacyPlain` 时渲染。`PaintChrome.tsx` 的 code 侧栏只渲染 `props.codeDock`，`data-open-count` 只统计 `CODE_DOCK_IDS` 中打开的数量。
- **专用顶部工具条**：新增 `host/paint/code/PaintCodeToolbar.tsx`，`data-mode="code"`；第一组为 `CODE_DOCK_MENU` 对应的 dock 开关（`code-dock-<id>`，`.on` 蓝色高亮表示打开），第二组只有 `适配`（`paint-fit`），第三组 `撤销` / `重做`（`paint-undo` / `paint-redo`）。`PaintShell.tsx` 在 code 素材下直接渲染该工具条，不再渲染 `PaintToolbar`（对象/编辑/骨架、选择/创建/绑定、手绘、通用 DockMenu 均不出现）；底部提示改「拖拽 / 滚轮 / 点击由素材当场计算 · 右侧面板调属性与试播动作」，状态显示加载错误 / 正在加载 / `程序化实例预览`。
- **X 位移**：`projects/belief-net/prototypes/belief-net/code.js`（同步工作区模板 `tmp/belief-code.template.js`）新增公开属性 `x: { label: 'X 位移', default: 0, min: -400, max: 400, step: 4, unit: 'px' }`；`projectAll` 返回 `shiftX`，`draw` 只把 `drawEdges / drawOneNode / drawLabels` 包进 `raster.save(); raster.translate(shiftX, 0); … raster.restore()`，背景/星空/HUD 保持固定；`pickNode` 以 `event.x - shiftX` 命中校正。
- **样式**：`.docks[data-mode='code'] .dock:not([hidden]) + .dock:not([hidden])` 才画分隔线；去掉旧 `#code-properties` 底边/间距；`.code-tools .tgroup:first-child .brush.on` 用蓝灰高亮；`.code-hints` 作为独立 dock 去掉顶部虚线；`.code-reset-row` 改为虚线分隔。
- **验收**：`node tools/check-size.mjs`、两份 `tsc --noEmit` 通过；Playwright（1440×900 2x，belief-net + 5174 writer）：顶部仅 `基础属性 动作 操作提示 适配 撤销 重做` 六键、无 fig 工具；右栏三张 dock 标题依次为 `基础属性 / 动作 / 操作提示`，基础属性四行 `偏航 31.5 / 俯仰 -6.9 / 缩放 1 / X 位移 0`，动作两张卡 + `＋ 新建包装`，提示含拖动/滚轮/点击；X 位移填 -160 后画布 dataURL 变化；顶部按钮与 dock 头 × 可关闭/重开，`data-open-count` 3→2 且关闭后下一张 dock 紧贴补位（gap=0）；折叠按钮可用；0 console/page error。全量 `npm run check` 171 files / 1361 tests 通过。样式归档 `user-style-preferences` §1.6.50；截图 `assets/ref-paint-code-horizontal-docks.png`、`assets/impl-paint-code-docks.png`、`assets/impl-paint-code-docks-panel.png`、`assets/impl-paint-code-x-shift.png`。

### 绘画区对象状态 dock + 几何画布 + 动作 dock 内嵌单段 block 时间轴（K14.4，2026-12-23）

- **四 dock**：`dock-layout.ts` / `dock-availability.ts` / `dock-events.ts` 在 `code-base / code-actions / code-hints` 之外新增 `code-object`（对象状态）；`CODE_DOCK_MENU` 顺序为 `基础属性 / 对象状态 / 动作 / 操作提示`，首次进入自动打开四坞，`PaintCodeToolbar` 与 `PaintChrome` 计数自动跟随。
- **对象状态（非事件关联基础变换）**：`host/paint/code/paint-code-object.ts` 定义 `{x,y,rot,scale}`（x/y 为包围盒中心在 1920×1080 画幅坐标，默认 960/540），`PaintCodeDock.tsx` 的 `ObjectStateDock` 提供 `code-object-{x,y,rot,scale}` 与 `code-object-reset`，`usePaintCode.ts` 持有会话预览态 `object / setObjectField / resetObject`，不写盘；`PaintCodeStage` 在绘画区调用 `paintCodeFrame` 应用 `drawOrigin` 等价的基础变换并把 `rot / scale` 传给 `Material.draw`。
- **几何画布与 bbox**：`PaintCodeStage` 改用 `CanvasViewport`（`paint-code-canvas`），`paint-code-frame.ts` 用几何 `fitOf` 适配 1920×1080 画框、`drawBackdrop` 画网格坐标轴、绘制画框与随变换旋转缩放的蓝色虚线 bbox 及尺寸标签；`usePaintCodePointer` 改用 `codeLocalOf` 随平移/缩放/对象变换反算局部坐标，`wheel` 事件由 `CanvasViewport.onWheelCapture` 先判定：指针在 bbox 内走素材 `wheelBy`，bbox 外走 `useCanvasZoom` 画布缩放；`PaintStage` 把 `fitKey/showGrid/showAxes` 透传给 `PaintCodeStage`，`适配` 与双击同走重适配。
- **包装即关键帧**：`contract/schema/custom-actions.ts` 新增 `CustomActionKeySchema`（`{t,v}` 严格递增）与 `CustomActionTrack.keys`（与 `from/to` 互斥，旧 from/to 兼容）；`runtime/interpreters/code-controls.ts::assertCustomActions` 把轨道归一为关键帧并按 `linear / inOut` 分段插值（校验关键帧在 `0..dur` 内），仍编译成同一 `ActionWrap`，烘焙/剪辑区消费不变。
- **动作 dock 时间轴编辑器**：`PaintCodeActionEditor.tsx` + `PaintCodeEditorParts`（元信息 / 选中帧面板 / 预览 hook）+ `paint-code-action-model.ts`（草稿模型与 reducer，含时长缩放关键帧、邻居夹取、补充当前属性值打帧、删帧至少留一帧）+ `PaintCodeMiniTimeline.tsx`（单个金色边框 block，多属性轨道行，菱形关键帧；点轨道 seek 预览、拖菱形改时间、选中帧改时间/值/删帧、`＋ 在 Xs 打关键帧`）。保存写 `customActions[].tracks[].keys`；旧 from/to 打开编辑器时折成首尾两帧。
- **验收**：`node tools/check-size.mjs` 通过（≤400 行/≤80 行/≤8 导出）；`npm run check` 171 files / 1364 tests 通过；Playwright（1440×900 2x，belief-net + 重启后的 5174 writer）：对象 x=1160 / scale=0.6 / rot=12 画布 dataURL 变化、复位恢复；bbox 内滚轮 zoom 1→1.075、bbox 外滚轮不变；拖拽 yaw 31.5→41.814；点击触发试播进度条；新建 yaw 3 关键帧（0s 31.5 / 0.5s 55 / 1s 60）保存落盘、试播中点 55.597 末帧 60、刷新后编辑回填 3 帧、删帧剩 2 帧；0 pageerror / console error。样式归档 `user-style-preferences` §1.6.51；截图 `assets/impl-paint-object-state.png`、`assets/impl-paint-object-transformed.png`、`assets/impl-paint-keyframe-editor.png`、`assets/impl-paint-keyframe-reload.png`。

> 注：本节「对象状态不写盘」「bbox 内直接转发素材事件」的口径已被 K14.5 的选中态 + 事件按钮门控 + placement 落盘替代。

### 绘画区程序化实例选中态 + bbox 手势 + 鼠标事件门控 + placement 落盘（K14.5，2026-12-23）

- **对象态与事件态分离**：用户确认「先选中几何实例进入选中态才能操控；对象态不直接操作实例内部变化，必须点击鼠标事件按钮才进入该事件控制态」。`usePaintCodeInteraction.ts` 持 `selected` 与 `eventModes{click,drag,wheel}`，未选中时基础属性、对象状态字段与事件按钮全部禁用（`code-base-hint` 提示先选中）；点选按变换后的 bbox 命中，不走素材 `pickNode`；bbox 外点击（含事件态）取消选中并清空事件勾选；切换 proto kind 自动复位。
- **bbox 与手势**：`paint-code-bbox.ts` 提供屏幕四角 / 旋转手柄 / 命中 / 拖拽数学（`BBOX_HANDLES`），`paint-code-pointer.ts` 指針對象态（bbox 内拖=移动，四角=按中心等比缩放，上方圆点=旋转且 Shift 15° 吸附）与事件态（bbox 内按勾选事件转发素材，未勾事件不响应也不回落移动视窗）；`code-object-*` 标签明确为 `视窗 X / 视窗 Y / 旋转 / 缩放`，与素材内容属性 `X 位移` 区分。视觉：未选中虚蓝线；选中实蓝线 + 四角白方块 + 上方旋转圆点连线；开启任意事件后变金色实线、隐藏手柄、标签加 `· 鼠标事件`，同时关闭双击适配；事件态 bbox 外点击由宿主取消选中。滚轮仅在选中 + 勾选滚轮 + bbox 内交给素材，否则走画布缩放。
- **鼠标事件按钮**：`EventToggles` 按素材实际 bindings 动态渲染「点击 / 拖拽 / 滚轮」（`code-event-click/drag/wheel`，可多选，`aria-pressed` 蓝底高亮），未选中禁用；K14.6 起从对象 dock 移到独立「事件」dock。拖拽位移 ≥3px 记 `moved` 抑制 click；未勾 drag 时拖动不响应；取消选中或切换实例自动清空。
- **placement 落盘与剪辑区沿用**：`contract/schema/prototype.ts` 的 `CodeProtoShape` 新增可选 `placement: CoreTransformSchema`（x/y 为 bbox 中心在 1920×1080 设计画幅坐标，缺省 960/540/0/1，strict）；新增 `code-proto-writer.ts::writeCodePlacement`（乐观 applyProto + serialized 队列 fresh scene 重算 prev/next + commit + 失败回滚）、`usePaintCodeObject.ts`（读 / 预览 / 提交 / 复位，写盘前 x/y/rot 两位、scale 三位小数）；复位也落盘。剪辑区 `clip-ops.ts::addInstanceOf` 经 `initialPlacementOf` 直接沿用 placement：按 1920×1080 的 x/y 比例换算到 `project.output`，rot/scale 原样沿用。
- **验收**：`npm run check` 173 files / 1375 tests 通过（含 types、layers、size、migrate）。Playwright 全流程（`tmp/check_paint_select_events_e2e.py`，1440×900 2x，belief-net + 5174 writer）：未选中五字段/三事件按钮禁用 + 提示；点选解禁且画布变化；拖 bbox 写盘 x/y；复位；四角缩放→scale≈0.8；旋转手柄→rot≈90；点外取消重新禁用；对象态滚轮只走画布缩放不改素材 zoom；开滚轮后 bbox 内改素材 zoom、bbox 外不改；开拖拽后 bbox 内改 yaw 且对象 x 不变、松手不触发 click；同时开点击+拖拽时拖动不回落 click、单击出现试播进度；事件态点 bbox 外退出选中并清空三个事件按钮；数值改 x=1160/rot=12/scale=0.6 落盘并在刷新后保留；0 pageerror / console error；测试后已恢复 `proto.json` 备份。样式归档 `user-style-preferences` §1.6.52；截图 `assets/impl-paint-select-deselected.png`、`selected.png`、`rotated.png`、`event-modes.png`、`persisted.png`。

### 绘画区程序化实例：四坞更名「对象|属性|动作|事件」+ 独立事件 dock + 动作编辑器去锁帧加试播（K14.6，2026-12-23）

- **四坞与顶部按钮组**：`CODE_DOCK_MENU` 改为 `code-object 对象` / `code-base 属性` / `code-actions 动作` / `code-events 事件`（原 `code-hints 操作提示` 改名 `code-events`）；`PaintCodeDock` 按此顺序渲染四张 DockFrame（标题同步为 对象 / 属性 / 动作 / 事件），`dock-availability`、`dock-events`、`PaintShell` 底部提示同步更新；`EventToggles` 从 `ObjectStateDock` 移到事件 dock 顶部，下方接 `BindingHints`；对象 dock 文案改为指向「事件」面板。样式 `.code-event-section` 去顶部分隔线、`.code-hints` 加虚线顶分隔。
- **绘画区动作去锁帧**：`PaintCodeActionEditorParts` 删除「锁定关键帧时长」checkbox 与时长禁用；`paint-code-action-model.ts` 删 `lockDur` state / `lock` action，`buildDef` 输出 `lockDur:false`；`PaintCodeActions` 动作行 meta 只显示 `可调时长` 且时长输入不因 `action.lockDur` 禁用；`usePaintCodePlayback.setActionDur` 不再拦截 `lockDur`。剪辑区锁帧（添加表单 checkbox / 强制锁 / `frameLocks`）保持不动。
- **动作编辑器试播**：`PaintCodeActionEditor` 底部改为三颗等宽按钮 `试播 | 保存包装 | 取消`，新增 `useDraftPreview.ts` 管理 rAF：按当前草稿关键帧从 0s 播到 `state.dur`，用 `dispatch(seek)` 驱动既有 `useActionPreview` 写预览属性并移动迷你时间轴播放头，不保存、不写 `proto.json`；播放中按钮变「停止」可中途停住，播完回到「试播」并停在末帧；点轨道/改轨道/保存/取消前先 `stop()`；无勾选轨道提示「先勾选一个参与变化的属性轨道」。`PaintCodeActionEditor` 函数拆出 hook 后满足 ≤80 行。
- **验收**：`npm run check` 173 files / 1375 tests 通过（含 types / layers / size / migrate）。Playwright（`tmp/check_paint_docks_actions_e2e.py`，1440×900 2x，belief-net + 5174 writer）：顶部按钮文字顺序 `对象/属性/动作/事件` 且 testid 顺序 `code-object/code-base/code-actions/code-events`；四 dock 标题同序；事件按钮位于 `[data-dock="code-events"]`、对象 dock 内无事件按钮；选中后事件按钮解禁并可开关；新建包装编辑器无 `code-editor-lock` 与「锁」文案、时长可用、底部三按钮同 y；无轨道点试播报错；勾偏航并把终点改 120：试播中按钮「停止」且 yaw 在中间值、再点可停、重新试播到末帧 yaw=120 且播放头 `1 / 1s`、画布 dataURL 变化；取消后 `proto.json` sha256 不变且无 `customActions`；0 pageerror / console error。测试后已恢复 `proto.json` 备份。样式归档 `user-style-preferences` §1.6.53；截图 `assets/impl-paint-docks-renamed.png`、`impl-paint-event-dock.png`、`impl-paint-action-preview.png`、`impl-paint-action-no-lock.png`。

### 绘画区动作包装：全局帧快照模型 + 剪辑区同款刻度/时针/单 block 时间轴（K14.7，2026-12-23）

- **纠正口径**：用户指出绘画区动作编辑器按「偏航 / 俯仰属性轨道分别打关键帧」与剪辑区统一帧模型不一致；要求「关键帧就是记录所有属性，没有分属性轨打关键帧的设计」「时间轴横条，有时针可以逐帧看，底下就是一个 block，形式和剪辑区一摸一样」。
- **模型（`host/paint/code/paint-code-action-model.ts`）**：`FrameDraft` 为 `{id,t,values}` 完整快照，`ActionEditorState` 改为 `frames / selectedFrameId / playhead / previewTick / error`。新建包装仅 1 帧（t=0，记录全部可编辑连续属性当前值）；`addFrame` 把 `live` 中全部属性当时值写入新帧（缺失则用当前帧插值兜底）；`setFrameValue` 改选中帧某个属性；`deleteFrame` 至少保留 1 帧。编辑旧包装时 `frameTimesOf` 取所有轨道 key 时间并集（旧 `from/to` 补 0 与 dur，混合 keys + from/to 也补 dur），`valuesAt` 按 easing 采样/取当前值生成每帧完整属性集。`buildDef` 校验名称/时长/帧时间递增/每属性值为有限数后，为 `editablePropsOf` 的每个属性生成相同全局帧时间数组的 `keys`，输出 `lockDur:false` 的既有 `customActions` 轨道契约，剪辑区直接消费。`moveFrame` 沿用相邻帧夹取（±0.01，不跨帧）；改时长按比例缩放帧时间。
- **编辑器 UI（`PaintCodeActionEditorParts.tsx` / `PaintCodeMiniTimeline.tsx` / `PaintCodeActionEditor.tsx`）**：删掉属性勾选轨道行；`useActionPreview` 对帧快照 `values` 中所有可写属性用 `sampleFrames` 在播放头统一采样写预览；底部选中帧面板为时间输入 + 删帧 + 两列全部属性值网格，顶部「＋ 在 Xs 打关键帧」（时间显示按两位小数、`addFrame` 用两位小数时刻）。`PaintCodeMiniTimeline` 拆出 `FrameKey` / `MiniBlock` 控制函数行数，结构为 `.code-mt-head`（时间轴 + `code-mt-now` 当前/总时长）→ `.code-mt-track`（可聚焦，`data-testid=code-mt-track`）内 `.clip-tl-ruler.code-mt-ruler`（刻度 `TICK_CANDIDATES/ticksOf`，末刻度右对齐）→ `.code-mt-body` 内 `.clip-tl-block.existence-block.code-mt-block`（青蓝渐变、圆角 5px、高 38px、标题 `.clip-tl-name`）→ `.clip-tl-key-row` 全局金色菱形 `.clip-tl-key.code-mt-key`（`code-mt-key-${i}`，带 `data-frame-id`、`data-key-t`，tooltip 列出全部属性值）→ `.clip-tl-prop-lane` 属性线（金色线连首尾帧、每帧圆点）→ `.clip-tl-playhead.code-mt-playhead`（白线 + knob + 仅标尺高 24px 的 `code-mt-playhead-hit`）。`pointerdown/move` 在 track 上定位（点刻度/空白/拖时针都 seek），`←/→` 按 `1/fps` 逐帧、`Home/End` 到首尾；拖菱形 `onMoveFrame`；定位/选帧/拖帧前均 `preview.stop()`。`useDraftPreview` 可用性改判 `frames.length>0` 且首帧 values 含可写属性。
- **样式（`host/paint/paint-shell-extra.css`）**：删除旧 `.code-mt-block/.code-mt-row/.code-mt-bar/.code-mt-line/.code-mt-val` 等轨道行样式，新增 `.code-mt-track` / `.code-mt-body` / `.code-mt-track .clip-tl-ruler` / `.code-mt-track .clip-tl-block` / `.code-mt-tick.is-end` / `.code-mt-fields` 两列属性网格 / `.code-mt-prop`；借助 paint 页已加载的 `/host/clip/clip.css` 与更高优先级选择器沿用剪辑区 block / key / playhead 视觉。
- **验收**：`npm run check` 174 files / 1387 tests 通过（新增 `tests/unit/paint-code-action-model.test.ts` 12 条：全局帧快照、重复打帧/删帧边界、拖帧夹取、时长缩放、sampleFrames、保存同组帧时间、proto schema + createCode 编译 + evalAction/bakeAction 剪辑区消费、旧 from/to 折算、混合轨道补 dur、保存校验）。Playwright（`tmp/check_paint_block_timeline_e2e.py`，1440×900 2x，belief-net + 5174 writer）：无属性轨道/勾选行；block 背景 `linear-gradient(rgb(63,142,163) 0%, rgb(45,112,135) 100%)`、圆角 5px、高 38px、ruler 24px、block 宽与 track 一致；新建 1 帧 → 改 yaw=0 → End 到 1s 改 yaw=120 打帧 → 逐帧到 0.5s 插值 59.4 → 改 100 打帧，3 颗全局菱形时间 `['0','0.5','1']`，tooltip 含全部 4 属性；拖菱形 0.5→0.75、回 0.5；方向键步进 1/30s（yaw 6.6）与 Home/End；拖时针到 0.25s（yaw 50）；试播中 yaw 中间值、停止、重播到末帧 yaw=120 且画布 dataURL 变化；保存后 `proto.json` 写入 4 条属性轨道（yaw/pitch/zoom/x）全部 keys 时间 `[0,0.5,1]`、yaw 值 `[0,100,120]`、`lockDur:false`；刷新重开回填 3 帧；0 报错；测试后恢复 `proto.json` 备份并用 sha256 校验。另 `tmp/check_proc_cube_legacy.py` 验证 proc-cube 旧 `custom-1`（仅 yaw from/to）打开为 2 帧完整快照（yaw 0→11、pitch 26 保留），取消后 proto 未变。样式归档 `user-style-preferences` §1.6.54；截图 `assets/ref-paint-action-attr-tracks.png`、`ref-clip-block-frame-model.png`、`impl-paint-block-3keys.png`、`impl-paint-block-preview.png`、`impl-paint-block-reload.png`。

### 绘画区程序化实例：右上浮层 dock + 对象/属性互斥 + 顶部「创建」独立创建动作 dock + 属性单一来源（K14.8，2026-12-23）

- **纠正口径**：用户指出「功能是有了但是东西没串起来」：对象 dock 删多余文案只留复位按钮并挂右上角浮层；属性也做成 dock 且与对象互斥；顶部加「创建」按钮出现独立创建动作 dock（不与属性互斥）；创建动作 dock 不显示任何属性输入，打关键帧只记录属性 dock 当前状态，属性只在属性 dock 一处编辑。
- **浮层 dock 与互斥（`dock-layout.ts` / `dock-events.ts` / `dock-availability.ts` / `paint-shell-extra.css`）**：撤销此前「占满右侧 320px 静态侧栏」口径，恢复 `.docks[data-mode='code']` 基础浮层定位（`position:absolute; top:var(--paint-docks-top); right:14px; bottom:38px; width:320px; pointer-events:none; overflow-y:auto; z-index:7`），dock 仍为圆角 8px 深色卡片，画布保持整宽（1440 视口实测 dock x=1106..1426 / y=79..862，toolbar 底 71，canvas x=292..1440）。`closePair` 增加 `code-object↔code-base` 双向互斥；进入 code 素材默认关闭 `code-object/code-create`、打开 `code-base/code-actions/code-events`。
- **对象 dock 清理**：删除 `code-object-note` 大段说明与「画幅 1920×1080 · 中心默认 960,540 / 保存中…」文案，只保留四行视窗字段 `视窗 X / 视窗 Y / 旋转 / 缩放` + 右对齐单颗「复位」按钮（`code-object-reset`，64×26、`white-space:nowrap`），`code-object-error` 保留；`.code-object-note` / `#code-object` 旧 span 布局样式删除。
- **顶部「创建」与独立创建动作 dock（`host/paint/code/usePaintCodeActionDraft.ts` / `PaintCodeDock.tsx` / `PaintCodeActions.tsx` / `PaintCodeActionEditor.tsx`）**：`CODE_DOCK_MENU` 顺序 `对象 / 属性 / 动作 / 事件 / 创建`（新增 `code-create`）；草稿状态从 `PaintCodeActionEditor` 提升到 `usePaintCodeActionDraft`（`ActionEditorState | null`、`editing{id,initial}`、`openNew/openEdit/close/syncLive/forget`、proto 切换清理）。顶部「创建」与动作 dock 的「＋ 新建包装」都调 `openNew` 打开/重置该 dock；动作行「编辑」调 `openEdit` 复用同一 dock（标题随来源「创建动作 / 编辑动作」，summary `custom-N`）。`CodeCreateDock` 位于属性 dock 与动作 dock 之间、与属性可同屏；×/顶部按钮仅隐藏保留草稿，保存/取消/删除动作才清空关闭。`PaintCodeActionEditor` 改接外部 `state/dispatch`，删除内层 `.code-editor-title`，`.code-editor` 去内层边框背景。
- **属性单一来源与实时同步**：`PaintCodeActionEditorParts` 删除全部属性值网格（`FrameValueGrid`、`code-key-v-*`、`code-mt-values`），选中帧面板只保留时间输入 + 删帧；`PaintCodeMiniTimeline` 不再接 `props`，菱形 tooltip 只显示时间。属性输入只存在于「属性」dock（`code-prop-*`）；`paint-code-action-model.ts` 新增 `syncLive{values}`：当选中帧时间与播放头相等（<1e-6）时把属性 dock 改动写回该帧 `values`（不新增键、不递增 previewTick），播放头不在选中帧时只改 live 状态；打关键帧仍由 `addFrame` 快照当前全部属性。`initActionEditor` 的 `previewTick` 改为 1，打开草稿/旧包装时立即把首帧状态写回 live 属性。属性「复位属性与时长」也经 `syncLive` 同步选中帧。
- **验收**：`npm run check` 174 files / 1388 tests 通过（`tests/unit/paint-code-action-model.test.ts` 新增 `syncLive` 1 条，共 13 条）；Playwright（`tmp/check_paint_docks_create_e2e.py`，1440×900 2x）：初始按钮顺序与默认开项、dock 浮层几何/卡片样式/画布整宽、对象↔属性双向互斥、对象 dock 仅四字段+单复位按钮、创建 dock 与属性同屏位于动作之上且无属性输入/无 `code-key-v-*`、选中帧时属性改 0→End 回读 0、1s yaw120 / 0.5s yaw100 打帧、选 0s 改 10 / 选 0.5s 改 80 不点打帧即回读、试播中 yaw 46.078 末帧 120、保存写盘 `lockDur:false` 四属性 keys `[0,0.5,1]`、yaw `[10,80,120]`、刷新后编辑复用「编辑动作 CUSTOM-1」回填 3 帧且属性 dock yaw=10、取消后顶部创建得到 `CUSTOM-2`、0 报错、`proto.json` 恢复 sha256 校验；`tmp/check_proc_cube_legacy.py` 验证旧 from/to 折算 2 帧后属性 dock 显示 yaw 0→11 / pitch 26（取消不改盘）。样式归档 `user-style-preferences` §1.6.55；截图 `assets/ref-paint-object-dock-copy.png`、`impl-paint-docks-floating.png`、`impl-paint-object-dock-clean.png`、`impl-paint-create-dock-props.png`、`impl-paint-create-dock-3keys.png`、`impl-paint-create-dock-edit.png`。

### 绘画区程序化实例：属性 dock 收拢动作/事件分区 + 顶部收为 对象|属性|动作 + 动作 dock 入口与编辑级联（K14.9，2026-12-23）

- **纠正口径**：用户要求「属性面板把动作和事件收集起来，做成这种分区形式，创建改名为动作按钮，后续顶部按钮组收为 对象|属性|动作；动作 dock 在属性下面出现，如果属性 dock 存在的话；动作 dock 放【新建动作】【编辑动作】；点击编辑动作先级联出现可编辑的动作按钮，点击这个按钮才进入对应动作编辑 dock」。
- **dock 注册收口（`dock-layout.ts` / `dock-events.ts` / `dock-availability.ts`）**：`CODE_DOCK_MENU` 收为 `code-object 对象` / `code-base 属性` / `code-create 动作`（原「创建」按钮改名「动作」）；`PaintDockId` 与 `dockAvailable` 去掉 `code-actions / code-events`；进入 code 素材默认只开 `code-base`（对象 / 动作收起）。DOM 顺序仍为 对象 → 属性 → 动作，`.docks` 为纵向 flex：动作 dock 与属性同开时排在属性下方（实测 base bottom+8），属性关闭时动作 dock 顶到容器顶部；对象↔属性互斥保持不变。
- **属性 dock 内分区（`PaintCodeDock.tsx`）**：`CodePropertyDock` 在属性字段与复位按钮之后加入两个通用 `DockSection`：`动作`（`count=material.actions.length`，`testId="code-prop-actions"`，默认收起）内嵌 `PaintCodeActions` 动作列表；`事件`（`count=eventCountOf(code)`，`testId="code-prop-events"`，默认收起）内嵌 `EventToggles` + `BindingHints`。独立 `DockFrame(code-actions / code-events)` 删除；`PaintCodeActions` 去掉旧「共 N 个 / ＋ 新建包装」头（新建入口已归动作 dock），`EventToggles` 去掉重复的「鼠标事件」小标题。分区默认收起使属性面板保持 316px 高，动作 dock 入口（85px）与编辑器（约 338px）都能与属性同屏不滚出视口；展开分区后属性 dock 可滚动查看全部动作卡与事件绑定说明。
- **动作 dock 入口视图（新增 `host/paint/code/PaintCodeActionDock.tsx`）**：`editing === null` 时 `DockFrame(id="code-create", title="动作")` 渲染 `ActionMenu`：并排两枚 30px 按钮 `新建动作`（`code-new-action`，主色）/ `编辑动作`（`code-edit-action`，`aria-expanded`）。点「新建动作」调 `draft.openNew()` 载入新草稿 `custom-N` 并切到「创建动作 CUSTOM-N」编辑器；「编辑动作」点击后先级联展开 `EditableActionList`（`code-edit-pick`），按 `proto.customActions` 顺序映射到 `material.actions` 渲染可编辑动作按钮 `code-edit-pick-${id}`（显示动作名 + `custom-N`），点击某个按钮才调 `draft.openEdit(action)` 进入「编辑动作 CUSTOM-N」编辑器；没有自定义动作时显示空提示「还没有可编辑的自定义动作，先点「新建动作」」，不直接进入编辑器。编辑器视图沿用 `PaintCodeActionEditor`（标题「创建动作 / 编辑动作」+ summary `custom-N`）。
- **草稿生命周期（`usePaintCodeActionDraft.ts`）**：删除「dock 一打开就自动 load 新草稿」effect，打开动作 dock 先停在入口；`openNew/openEdit` 继续 `layout.open('code-create')`；保存 / 取消编辑器走 `close()` 只清空 `editing`（动作 dock 保持打开并回到入口视图）；删除当前编辑动作 `forget` 只清 `editing`；切换 proto 仍清草稿并关闭动作 dock；× / 顶部「动作」仅隐藏 dock，编辑中隐藏再打开仍回到当前编辑器草稿。
- **样式（`paint-shell-extra.css`）**：删除 `.code-actions-head` / `.code-new-action` 旧规则；新增 `.dock[data-dock='code-base'] .dock-sect-b` 间距与动作列表 flex gap、`.code-action-menu-btns`（并排）、`.code-action-entry`（含 `.is-primary` / hover / `aria-expanded` / disabled）、`.code-action-pick` / `.code-action-pick-btn`（名称 + 小号灰字 id，不再 uppercase）/ `.code-action-empty`。对象 dock、浮层定位、属性字段与属性单一来源样式保持不变。
- **验收**：`npm run check` 174 files / 1388 tests 通过（types / size 门禁单独通过）。Playwright（`tmp/check_paint_docks_create_e2e.py`，1440×900 2x，belief-net + 5174 writer）：顶部仅 `对象/属性/动作`、默认只开 `code-base`；属性内 `动作·2` / `事件·3` 两分区默认收起，内容 `code-actions` / `code-events` 位于属性 dock 内且无独立 `.dock[data-dock=code-actions/events]`；展开两分区可见动作卡与事件按钮、属性内无新建按钮；对象↔属性互斥与对象 dock 四字段+单复位按钮保持；点顶部「动作」出现动作 dock 入口（标题 `动作`、按钮 `新建动作/编辑动作`），与属性同屏时 `create.top = base.bottom + 8`、同宽同 x，关掉属性后动作 dock 回到 top=79；`编辑动作` 无自定义动作时给空提示且不跳编辑器；`新建动作` 进入 `创建动作 CUSTOM-1` 编辑器且与属性同屏（base 316px + create 338px 全可见）、无 `code-key-v-*`/无属性网格/无属性文案；属性选中帧同步、3 关键帧、试播、保存写盘（四属性 keys `[0,0.5,1]`、yaw `[10,80,120]`、`lockDur:false`）同前；保存后动作 dock 仍在并回到入口、属性动作分区计数变 `动作·3` 且出现 `code-action-custom-1`；刷新后展开动作分区点行「编辑」进入「编辑动作 CUSTOM-1」3 帧、取消回到动作入口；`编辑动作` 级联仅 1 枚 `摆头 custom-1` 按钮，点击进入编辑 3 帧、取消回入口；再点新建动作得到 `CUSTOM-2`；顶部动作可收起/再展开回入口；0 pageerror / console error；`proto.json` 恢复并校验原 sha256。`tmp/check_proc_cube_legacy.py` 同步展开动作分区后验证旧 `from/to` 折算 2 帧（yaw 0→11、pitch 26）仍通过。样式归档 `user-style-preferences` §1.6.56；截图 `assets/ref-paint-property-sections.png`、`impl-paint-zones-initial.png`、`impl-paint-prop-sections-open.png`、`impl-paint-action-dock-menu.png`、`impl-paint-action-edit-pick.png`、`impl-paint-action-dock-below-props.png`。

### 绘画区程序化实例：帮助文案收进圆形 ? helper 与默认收起的「帮助」分区（K14.10，2026-12-23）

- **口径**：用户要求「help 收纳到帮助分区，或者用 help 的那个圆形问号图标放到对应能力点作为 helper 来收纳，尽量保证 dock 内内容简洁」。
- **通用组件**：新增 `host/components/ui/HelpTip.tsx`（`<i class="help-tip" title="…" role="img" aria-label="…">?</i>`，点它不折叠所在 `summary`）；样式在 `paint-shell-extra.css` 复刻剪辑区 `.ci-help` 的 12×12 圆形描边问号。`DockFrame` 新增可选 `help?: string`（标题旁显示 `?`，`data-testid="dock-${id}-help"`），`DockSection` 新增可选 `help?: string`（标题计数后显示 `?`，`data-testid="${testId}-help"`）。
- **属性 dock**：删除原先常驻的 `code-base-hint` 虚线提示框、`code-bindings` 多段事件说明和旧式素材大段 `code-legacy-note`；`属性` 标题旁 `?` 按选中态/旧式素材动态给短提示（未选中：先点 bbox 选中；已选中：调当前实例连续属性，关键帧记录全部属性；旧式：仅静态预览不写盘）。`动作` 分区标题 `?` 给播放/编辑/入口说明；`事件` 分区标题 `?` 汇总原 `BindingHints` 全部说明（含当前 drag/wheel/click 绑定行）。旧式素材正文只留一行「旧式静态素材：仅静态预览，不写盘。」。底部新增默认收起的 `DockSection(title="帮助", className="paint-help", testId="code-prop-help")`，收纳画布快捷键、素材 `${proto.kind}` 与 `proto.json` 保存说明，旧式素材额外给完整契约说明。
- **动作编辑器时间轴**：`PaintCodeMiniTimeline` 头 `时间轴` 旁加 `?`（`code-mt-help`）收纳「点刻度/拖时针、拖菱形改时间、方向键逐帧 Home/End、属性在属性 dock 调、选中帧改值写回该帧、点打关键帧记录全部属性」；删除底部常驻 `p.code-mt-tip`。`code-hints` / `code-select-hint` / `code-mt-tip` 旧 CSS 删除。
- **验收**：`npm run check:types`、`node tools/check-size.mjs` 通过；更新后的 `tmp/check_paint_docks_create_e2e.py` 全通（`DOCKS_ZONES_E2E_OK`，`proto.json` 恢复原 sha256）：初始属性 dock 高 319px（动作·2? / 事件·3? / 帮助 三个默认收起分区），`code-base-hint`/`code-bindings`/`.code-hints` 正文均不存在，标题 `?` 的 title 为对应能力说明，帮助分区展开显示画布与 proto.json 文案；编辑器时间轴 `?` 12×12 且 title 含属性 dock/打关键帧，`.code-mt-tip` 不存在。样式归档 `user-style-preferences` §1.6.57；截图 `assets/impl-paint-zones-initial.png`、`impl-paint-prop-sections-open.png`、`impl-paint-help-section.png`、`impl-paint-action-editor-help.png`。

### 绘画区程序化实例：动作分区改为紧包裹按钮横排 + 点击级联信息 + 右下角「播放」（K14.11，2026-12-23）

- **口径**：用户要求「动作这个做成点击级联，形式类似于剪辑区这个，也就是一个动作做一个按钮，不要求撑满一行，按钮长度大概包裹文字即可，点击级联出现信息，右下角加一个播放，点这个播放才播放」。
- **交互（`PaintCodeActions.tsx`）**：属性 dock「动作」分区不再是一动作一张大卡片。`PaintCodeActions` 维护 `selectedId`（默认 `null`），初始只显示动作按钮横排；每个动作一枚 `.code-action-tab`（testId `code-action-${id}`，`aria-pressed`，文字即动作名，如 `聚焦节点` / `回到全览` / 自定义 `摆头`），宽高由内容包裹（padding `0 9px`、高 26、`flex:0 0 auto; width:fit-content`），不撑满一行；点击切换选中，再点同一枚收起为 `null`；`actions` 变化且 `selectedId` 不存在时清空选中。选中后在其下方渲染 `ActionPanel`（`key=action.id`）：`.code-action-form`（testId `code-action-form-${id}`）内 `.code-action-fields` 为时长 `code-dur-${id}` + `ActionParamFields`（`code-param-${id}-${param}`）；`.code-action-meta`（`code-frames-${id}`）显示「可调时长」/「自定义 · 可调时长」+ `N 帧 @30fps`；底部 `.code-action-foot` 左侧自定义动作显示 `编辑`（`code-edit-${id}`）/ `删除`（`code-delete-${id}`），最右 `.code-action-play`（`code-play-${id}`，蓝底主按钮、`margin-left:auto`，min-width 62 / height 26）文案 `播放`、播放中 `播放中`，只有点击它才调用 `code.trigger(action.id, params)`；进度条 `code-play-progress`、错误 `code-action-error` 仍在容器底部。旧大卡片 DOM（`.code-action` / `.code-action-top` / `.code-play-btn` / `.code-action-ops`）删除。
- **样式（`paint-shell-extra.css`）**：新增 `.code-action-tabs`（flex wrap gap 6）、`.code-action-tab`（深蓝底 `#1b2533` 边框 `#34455c`、hover `#233247`、选中 `.on` `#2d4d70`/边框 `#5b86b8`/白字）、`.code-action-form`（margin-top 8、padding 9 10、边框 `#27313d`、圆角 7）、`.code-action-fields`、表单内 `.action-param-row/.action-param-field/select,input`、`.code-action-foot`（flex gap 6）、`.code-action-op`（26px 次按钮）、`.code-action-play`（右下角主按钮）；旧卡片 CSS 删除。
- **帮助文案（`PaintCodeDock.tsx`）**：动作分区 `?` 改为「点动作按钮展开时长 / 参数 / 帧数；点右下角「播放」才试播。自定义包装可编辑 / 删除，新建与编辑入口在顶部「动作」dock。」
- **验收**：`npm run check:types`、`node tools/check-size.mjs` 通过；`tmp/check_paint_docks_create_e2e.py`（`DOCKS_ZONES_E2E_OK`，proto.json 恢复原 sha256）新增断言：初始无 `code-action-form-*`、无 `code-play-progress`；`摆头` 按钮宽 <100 且不撑满 294 内容宽；点按钮才出现 `code-action-form-custom-1`，含 `自定义`/`@30fps`/`编辑`/`删除`/`播放`，播放按钮 62×26 贴表单右下角；不点播放无进度条；内置 `聚焦节点` 按钮 64×26、`回到全览` 64×26，点击后级联显示时长/目标/`34 帧 @30fps`/右下角 `播放`，未点播放无进度、无编辑删除；点 `code-play-select` 后才出现 `code-play-progress` 且按钮变 `播放中`，约 1.3s 后进度消失文案回 `播放`；再点同一动作按钮收起级联；0 报错。全量 `npm run check` 174 files / 1388 tests 通过。样式归档 `user-style-preferences` §1.6.58；截图 `assets/impl-paint-action-tabs-collapsed.png`、`impl-paint-action-tab-expanded.png`、`impl-paint-action-tab-playing.png`、`assets/ref-paint-actions-cascade.png`。

### 绘画区程序化实例：动作编辑器上半区放时间轴/选帧/打关键帧/删帧/试播，动作名等元信息下沉（K14.12，2026-12-23）

- **口径**：用户要求「时间轴相关比如时间，打关键帧，删帧放上面，播放放上面，底下才是动作名啥的，原因是方便和上面的属性进行联动查看，名字怎么样都无所谓」；目的：动作编辑器 dock 位于属性 dock 正下方，时间轴/打帧/试播贴到上半区后，边看上方属性值边操作下方时间轴无需越过名称/时长/曲线字段。
- **布局（`PaintCodeActionEditor.tsx`）**：编辑器子元素顺序改为 ① `PaintCodeMiniTimeline`（时间轴刻度/时针/block）→ ② `ActionFramePanel`（选中帧、`＋ 在 Xs 打关键帧`、时间输入、删帧）→ ③ `.btns.code-editor-preview-row`（单独一行整宽 `试播` 按钮 `code-editor-preview`，试播中 `停止`）→ ④ `.code-editor-meta`（虚线上边框；`ActionMetaFields` 名称/时长/曲线 + `code-editor-error` / `code-save-error`）→ ⑤ 底部 `.btns`（`保存包装` + `取消`）。`code-editor-preview` / `code-editor-save` 不再与 `取消` 同一行；`code-editor-dur` 在底部元信息区，但编辑时长/曲线 / 试播 / 保存行为与 testid 不变；编辑器 dock 高 342.5px（原 307.5px），在 base+create 同开时底边 748.6px 仍未超出 900 视口。
- **样式（`paint-shell-extra.css`）**：`.code-editor > .code-mt:first-child { margin-top: 0 }`；新增 `.code-editor-preview-row { margin-top: 6px }`（复用 `.btns` 单按钮整宽皮肤，294px 宽）与 `.code-editor-meta { margin-top: 8px; padding-top: 6px; border-top: 1px dashed #2a3442 }` + `.code-editor-meta > .row:first-child { margin-top: 0 }`，用虚线把上方时间轴/播放控制区与下方动作元信息区分开。`PaintCodeActionEditorParts.tsx` 顶部注释同步。
- **验收**：`npm run check:types`、`node tools/check-size.mjs` 通过；`tmp/check_paint_docks_create_e2e.py` 新增顺序断言（`code-mt` < `code-mt-frame` < `code-editor-preview` < `code-editor-label` ≤ `code-editor-dur` < `code-editor-easing` < `code-editor-save`，`code-editor-preview` 宽 = 编辑器内容宽 294，保存/取消同一行）并全通过 `DOCKS_ZONES_E2E_OK`（0 报错，`proto.json` 恢复原 sha256 `d31988e9…`）；全量 `npm run check` 174 files / 1388 tests 通过。样式归档 `user-style-preferences` §1.6.59；参考截图 `assets/ref-paint-editor-meta-top.png`；实现截图 `assets/impl-paint-editor-timeline-top.png`、`assets/impl-paint-editor-timeline-top-linked.png`。

### 剪辑区属性动作线对齐全局关键帧（K14.13，2026-12-23）

- **口径**：用户反馈「修复一下这个动作线和关键帧位置错位的问题」。根因：`contract/prop-lanes.ts::segmentsOf` 直接把 `propTracks` 相邻原始键（含动作块内 30fps 烘焙键）拼成过渡段并合并，线尾停在最后一个值变化烘焙键而不是动作结束帧，圆点又只取合并后 `segments` 端点，导致动作起止全局菱形处没有圆点。
- **修复（`contract/prop-lanes.ts`）**：`segments` 改为先把原始变化区间投影到 `coreKeyTimes(instance)` 的全局相邻帧区间（区间内有真实变化才成段，连续区间合并），线首尾必为全局帧时刻；新增 `PropActionLane.dots`：只收落在过渡段上的动作块首尾帧 + 块外手动属性键（块内烘焙键与无关 base 帧不画点）。`host/clip/ClipBlock.tsx` 的 `PropActionLane` 直接用 `lane.dots` 渲染圆点，不再从 `segments` 端点反推。
- **单测（`tests/unit/prop-lanes.test.ts`）**：新增 7 条中的「动作尾段值恒定但烘焙键提前停住」用例：两段动作 `[0.5,1.5]` / `[2,3]` 第二段 2.5s 后恒定，断言 `segments = [[0.5,3]]`、`dots = [0.5,1.5,2,3]`（旧实现线尾 2.5 且缺块首尾圆点）；手动键用例补 `dots = [0,0.5,1.5]`（常量尾键 2.5 不画点）。
- **验收**：聚焦 3 文件 13 tests 通过、`npx tsc --noEmit` 通过；浏览器实测 `projects/proc-cube/clips/intro.json` 的 `cube-pilot` 存在块：4 颗动作边界菱形 x = 704.9 / 894.9 / 947.9 / 1100.3，4 枚属性圆点与金线端点同 x 精确重合，金线由 111 起点 1.726s（704.9）延伸至 222 终点 3.807s（1100.3），不再停在块内烘焙帧 3.673s（1028.2）。截图归档 `assets/ref-clip-prop-lane-misaligned.png`、`assets/impl-clip-prop-lane-aligned.png`。
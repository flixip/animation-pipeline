// B1 · fig 解释器：proto.json → 骨链变换 → 部件绘制 / 盒子 / 派生能力
//
// 引擎私有区（tools/check-layers.mjs 守着）：Bone / Part / Paint 只出现在这里与
// contract/schema/fig.ts。渲染器要的是盒子与像素，不是骨——这条边界让"骨架语义错了"
// 只值得改这一个文件加一份样例，而不是重写变换链。
//
// 纯函数：不读时钟、不读随机、不碰 DOM（Raster 是 contract 里的最小画布面）。
import type { Box, Material, Raster, World } from '../../contract/types.ts';
import round4 from '../round.ts';
import type { FigProto, Part } from '../../contract/schema/fig.ts';
import { FigSpecSchema } from '../../contract/schema/fig.ts';
import { isLayerEdit, layerEditOf, layerIdOf, layersOf, orderedPartsOf } from './layers.ts';

// 骨链解算（DEG / Pose / Frame / framesOf / 取帧）在 fig-frames.ts：与"部件怎么画"分开读。
import { DEG, framesOf, pivotOf } from './fig-frames.ts';
import { partRigidOf, skinFramesOf } from './fig-skin.ts';
import { paintFramePart } from './fig-paint.ts';
import { drawSkinnedPart } from './fig-skinned-draw.ts';
import { paintedProto } from './fig-palette.ts';
import { addChainOf, addRootOf, bindPartOf, deleteBoneOf, dragOriginOf, dragTipOf, reparentAllOf, reparentOf, setAttrsOf } from './fig-struct.ts';
import { bindChainOf, unbindBonesOf } from './fig-bind.ts';
import { boundBoneIdsOf } from './fig-chain.ts';
import { addChildOf, setLenOf } from './fig-child.ts';
import { deleteSelectionOf } from './fig-delete.ts';
import { splitFacesOf } from './fig-face-split.ts';
import { rigTransformOf } from './fig-rig.ts';
import { orderEditOf } from './fig-order.ts';
import { groupEditOf } from './fig-group.ts';
import { areaEditOf } from './fig-area.ts';
import type { BoneEdit } from './fig-edit.ts';
export type { BoneEdit };
// 部件的"形"（量盒 / 改盒 / 圆角）在 fig-part.ts：对象态能改的就是这两样。
import { editPartOf, partBoxesOf, type PartEdit } from './fig-part.ts';
import { partAbilitiesOf } from './part-kind.ts';
import type { Frame, Pose } from './fig-frames.ts';

/**
 * 盒子 = 所有部件经骨链变换后的包围盒并集（H1-3 的 measure：刚体挂骨，不做蒙皮）。
 * 旋转后的部件取四角的外接轴对齐盒，不是原来的宽高。
 */
export function measureFig(proto: FigProto, pose: Pose): Box {
  const boxes = figPartBoxes(proto, pose);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const { box } of boxes) {
    x0 = Math.min(x0, box.x);
    y0 = Math.min(y0, box.y);
    x1 = Math.max(x1, box.x + box.w);
    y1 = Math.max(y1, box.y + box.h);
  }
  // 空白素材（0 部件）量出 0×0：它是"新建素材"的合法起点，画布空着，但不该让量盒抛错。
  if (!Number.isFinite(x0)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: round4(x0), y: round4(y0), w: round4(x1 - x0), h: round4(y1 - y0) };
}

/**
 * 每个部件的世界包围盒（B8h，对象态"点中哪一块"与选中框用）。
 *
 * 与 `measureFig` 同一套帧解算，只是不取并集——两处各算一遍等于两条几何链，
 * 画面上选中的框和量出来的盒子迟早会对不上。
 */
export function figPartBoxes(
  proto: FigProto,
  pose: Pose,
): readonly { readonly id: string; readonly box: Box }[] {
  return partBoxesOf(proto, pose);
}

/**
 * 骨链的可见几何：每根骨从关节（父链变换后的 `at`）沿自身朝向画 `len` 长。
 *
 * 坐标是**相对实例原点**的世界量（不含实例的 `at`），取景与缩放交给画布层。
 * `len` 到这一版才第一次有消费者——在那之前 schema 允许写、没有任何人读，
 * 于是"骨有多长"在画布上是不可见的（B7c 之前骨架态画布全空就是这个原因）。
 *
 * 零长的骨返回两端相同的线段：画布层据此画成关节圆点，不当作"没这根骨"。
 */
export function figSticks(
  proto: FigProto,
  pose: Pose,
): readonly { readonly id: string; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number }[] {
  const unit = proto.unit ?? 1;
  const frames = framesOf(proto, pose);

  return proto.bones.map((bone) => {
    const frame = frames.get(bone.id);
    if (frame === undefined) throw new Error(`骨 "${bone.id}" 没有变换：framesOf 应该覆盖全部骨`);
    const rad = frame.ang * DEG;
    const reach = bone.len * unit;
    return {
      id: bone.id,
      x1: frame.x,
      y1: frame.y,
      x2: frame.x + reach * Math.cos(rad),
      y2: frame.y + reach * Math.sin(rad),
    };
  });
}

/**
 * 骨架树：按根到叶返回 `{id, parent, depth, len, ang, name, wtR}`。
 *
 * 只给字符串与数字，不给 `Bone`：侧栏要画的是"谁是谁的子"，坞里要改的是 `len` / 静息 `ang` /
 * `name` / 范围归点半径这几个数。顺序沿用 `bones` 的书写顺序（schema 已保证父在子前），缩进由 `depth` 决定。
 */
export function figTree(proto: FigProto): readonly {
  readonly id: string;
  readonly parent: string | null;
  readonly depth: number;
  readonly len: number;
  readonly ang: number;
  readonly name: string | null;
  readonly wtR: number;
}[] {
  const depth = new Map<string, number>();
  return proto.bones.map((bone) => {
    const level = bone.parent === null ? 0 : (depth.get(bone.parent) ?? 0) + 1;
    depth.set(bone.id, level);
    // `len` / `ang` 是原型里的原值（不含 unit 、不含姿态）：坞里给人改的就是这两个数。
    return { id: bone.id, parent: bone.parent, depth: level, len: bone.len, ang: bone.ang, name: bone.name ?? null, wtR: bone.wtR ?? 0 };
  });
}

/**
 * 部件的绑定表：`{id, bone}`，`bone` 空 = 没绑（按实例局部画）。
 * 多骨绑定时额外带 `binds`（含基准骨在内的全部关系；单骨保持旧形状，宿主按 `bone` 读）。
 *
 * 给宿主用的中立形态：绑定入口（draw 的对象态）要列出"这个素材里有哪些部件、各挂哪根骨"，
 * 但它不许拿到 `Part`（引擎私有类型，check-layers 守着）。
 */
export function figPartBinds(
  proto: FigProto,
): readonly { readonly id: string; readonly bone: string | null; readonly binds?: readonly string[] }[] {
  return proto.parts.map((part) => {
    const bone = part.bone ?? null;
    const binds = boundBoneIdsOf(part);
    return binds.length > 1 ? { id: part.id, bone, binds } : { id: part.id, bone };
  });
}

/**
 * 改结构：返回**新原型**（不改入参）与被改/新加的骨 id。
 *
 * 只返回 `Prototype` 公共类型给调用方：host 拿不到 `bones` 的字段，也就没法在坞里"顺手"改别的。
 * 校验不在此处做——`write.mjs` 的 `schemaForFile` 会对整份文档重跑 `assertFig`，这里只保证形状对。
 */
/** IK 链必须是已存在骨组成的连续父子单链（根→末）。 */
function ikChainOk(proto: FigProto, chain: readonly string[]): boolean {
  if (chain.length < 2) return false;
  const parentOf = new Map(proto.bones.map((bone) => [bone.id, bone.parent] as const));
  if (!chain.every((id) => parentOf.has(id))) return false;
  return chain.slice(1).every((id, i) => parentOf.get(id) === chain[i]);
}

function setIkOf(proto: FigProto, chain: readonly string[] | null, enabled?: boolean): FigProto {
  if (chain === null) {
    const { ik: _drop, ...rest } = proto;
    return rest;
  }
  if (!ikChainOk(proto, chain)) throw new Error('IK 链必须由已存在的骨组成连续父子单链');
  return { ...proto, ik: { chain: [...chain], bend: proto.ik?.bend ?? 1, enabled: enabled ?? true } };
}

/** 删骨 / 换父后旧 IK 链若不再成立，整条摘掉，避免文件里留下指向坏链的 ik。 */
function pruneIkOf(proto: FigProto): FigProto {
  if (proto.ik === undefined || ikChainOk(proto, proto.ik.chain)) return proto;
  const { ik: _drop, ...rest } = proto;
  return rest;
}

/** PartEdit 每个 k 的结果骨 id 来源：`part` 取 `edit.part`，`bone` 取 `edit.bone ?? ''`，`none` 为空串。 */
const PART_EDIT_BONE: Record<PartEdit['k'], 'part' | 'bone' | 'none'> = {
  box: 'part', boxAll: 'none', rotate: 'none', rotateAll: 'none', scale: 'none', scaleAll: 'none',
  radius: 'part', points: 'part', weights: 'part', weightsAll: 'none', weightsReset: 'none',
  pointInsert: 'part', holeCut: 'part', pointConnect: 'part', pointAdd: 'part', pointDelete: 'part',
  edgeSubdivide: 'part', faceFill: 'part', edgeDissolve: 'part', edgePointsDelete: 'part',
  edgeFillet: 'part', faceFillet: 'part', edgeDelete: 'part', faceDelete: 'part', faceDeleteClean: 'part',
  faceMelt: 'part', faceDissolve: 'part', faceSplit: 'part', triangulate: 'part', style: 'part',
  partAdd: 'bone', rename: 'part', partAlpha: 'part', strokeAdd: 'part', strokeCreate: 'bone',
  strokeErase: 'none', strokeCutAll: 'none', strokeEraseAll: 'none', partDelete: 'part',
};
const PART_EDIT_KEYS: ReadonlySet<string> = new Set(Object.keys(PART_EDIT_BONE));

function isPartEdit(edit: { readonly k: string }): edit is PartEdit {
  return PART_EDIT_KEYS.has(edit.k);
}

/** 走通用 `editPartOf` 的部件编辑：结果骨 id 按 `PART_EDIT_BONE` 查表取。 */
function partEditResultOf(proto: FigProto, edit: PartEdit): { proto: FigProto; bone: string } {
  const out = editPartOf(proto, edit);
  const mode = PART_EDIT_BONE[edit.k];
  if (mode === 'none') return { proto: out, bone: '' };
  if (mode === 'part') return { proto: out, bone: 'part' in edit ? edit.part : '' };
  return { proto: out, bone: 'bone' in edit ? edit.bone ?? '' : '' };
}

/** 穷尽兜底：联合里出现未处理 / 未知的 k 一律抛错，不再静默当成 `add` 加子骨。 */
function rejectEdit(edit: never): never {
  throw new Error(`未知的素材编辑 k：${String((edit as { readonly k?: unknown }).k)}`);
}

export function figEdit(proto: FigProto, edit: BoneEdit): { proto: FigProto; bone: string; select?: readonly string[] } {
  if (isLayerEdit(edit)) {
    const out = layerEditOf(proto, edit);
    return { proto: out.proto, bone: out.layer ?? '' };
  }
  if (edit.k === 'reorder' || edit.k === 'duplicate') {
    const out = orderEditOf(proto, edit);
    return { proto: out.proto, bone: '', select: out.created };
  }
  if (edit.k === 'group' || edit.k === 'ungroup') {
    const out = groupEditOf(proto, edit);
    return { proto: out.proto, bone: '', select: out.select };
  }
  if (edit.k === 'merge' || edit.k === 'trim' || edit.k === 'trimIn' || edit.k === 'union') {
    const out = areaEditOf(proto, edit);
    return { proto: out.proto, bone: '', select: out.select };
  }
  if (edit.k === 'bone') return bindPartOf(proto, edit.part, edit.bone);
  if (edit.k === 'boneAll') {
    const next = edit.parts.reduce((out, id) => bindPartOf(out, id, edit.bone).proto, proto);
    return { proto: next, bone: edit.bone ?? '' };
  }
  if (edit.k === 'bones') return bindChainOf(proto, edit.parts, edit.bones);
  if (edit.k === 'unbind') return unbindBonesOf(proto, edit.parts, edit.bones);
  if (edit.k === 'rig') return { proto: rigTransformOf(proto, edit.bones, edit.sim), bone: edit.bones[0] ?? '' };
  if (edit.k === 'selectionDelete') return { proto: pruneIkOf(deleteSelectionOf(proto, edit)), bone: '' };
  if (edit.k === 'root') return addRootOf(proto);
  if (edit.k === 'chain') return addChainOf(proto, edit.points);
  if (edit.k === 'ang') return setAttrsOf(proto, edit.bone, { ang: edit.ang });
  if (edit.k === 'name') return setAttrsOf(proto, edit.bone, { name: edit.name });
  if (edit.k === 'wtR') return setAttrsOf(proto, edit.bone, { wtR: edit.wtR });
  if (edit.k === 'wtRAll') {
    const next = edit.bones.reduce((out, bone) => setAttrsOf(out, bone, { wtR: edit.wtR }).proto, proto);
    return { proto: next, bone: '' };
  }
  if (edit.k === 'parentAll') {
    const out = reparentAllOf(proto, edit.bones, edit.parent);
    return { ...out, proto: pruneIkOf(out.proto) };
  }
  if (edit.k === 'parent') {
    const out = reparentOf(proto, edit.bone, edit.parent);
    return { ...out, proto: pruneIkOf(out.proto) };
  }
  if (edit.k === 'end') return dragTipOf(proto, edit.bone, edit.worldAng, edit.len, edit.pose);
  if (edit.k === 'origin') return dragOriginOf(proto, edit.bone, edit.wx, edit.wy);
  if (edit.k === 'delete') return { proto: pruneIkOf(deleteBoneOf(proto, edit.bone)), bone: edit.bone };
  if (edit.k === 'ik') return { proto: setIkOf(proto, edit.chain, edit.enabled), bone: edit.chain?.[0] ?? '' };
  if (edit.k === 'len') return setLenOf(proto, edit.bone, edit.len);
  if (edit.k === 'add') return addChildOf(proto, edit.parent, edit.len);
  if (edit.k === 'faceSplit') {
    const out = splitFacesOf(proto, edit.part, edit.faces);
    return { proto: out.proto, bone: edit.part, select: [out.partId] };
  }
  if (edit.k === 'strokeCreate') {
    return { proto: editPartOf(proto, edit), bone: edit.bone ?? '', select: [edit.id] };
  }
  if (edit.k === 'strokeErase') {
    // 擦空的手绘实例会被删块：选择集跟着落空，别把部件 id 留在选中里。
    const out = editPartOf(proto, edit);
    const alive = out.parts.some((part) => part.id === edit.part);
    return { proto: out, bone: '', select: alive ? [edit.part] : [] };
  }
  if (edit.k === 'strokeEraseAll' || edit.k === 'strokeCutAll') {
    const out = editPartOf(proto, edit);
    const alive = new Set(out.parts.map((part) => part.id));
    return { proto: out, bone: '', select: edit.edits.map((item) => item.part).filter((id) => alive.has(id)) };
  }
  if (isPartEdit(edit)) return partEditResultOf(proto, edit);
  return rejectEdit(edit);
}

/** 在实例原点 `at` 上画出整只原型。原点只由 position 组决定，与姿态无关（H3 / D6）。 */
export function drawFig(
  proto: FigProto,
  pose: Pose,
  raster: Raster,
  at: World,
  label?: string,
  opts?: { readonly alphaOf?: (part: Part) => number },
  scale = 1,
  instanceRot = 0,
): void {
  const unit = proto.unit ?? 1;
  proto = paintedProto(proto); // M3-06 色板 token → 色值；没人用 token 时原样返回
  const skin = skinFramesOf(proto, pose);
  // M3-03 整层不透明度：画布与产物同一份口径（draw 的 `l.opacity`），层查表只建一次。
  const layerAlpha = new Map(layersOf(proto).map((layer) => [layer.id, layer.opacity ?? 1] as const));

  raster.save();
  raster.translate(at.x, at.y);
  if (scale !== 1) raster.scale(scale);
  if (instanceRot !== 0) raster.rotate(instanceRot * DEG);

  for (const part of orderedPartsOf(proto)) {
    // 画布上的拾取预览按部件压暗；产物不传 opts，逐件 1.0，像素与原有输出一致。
    // M3-07：素材自带透明度（draw `shape.alpha`）与层透明度、压暗、剪辑 alpha 一律相乘。
    const alpha = (opts?.alphaOf?.(part) ?? 1) * (layerAlpha.get(layerIdOf(proto, part)) ?? 1) * (part.alpha ?? 1);
    if (alpha <= 0) continue;
    // 只有出现逐点权重 / 多骨绑定才走蒙皮：单骨、无权重仍按旧的单帧变换画，
    // 栅格调用顺序与已有产物不变。
    const skinned = part.wts !== undefined || (part.binds?.length ?? 0) > 1;
    if (skinned && partAbilitiesOf(part).mesh) {
      drawSkinnedPart(proto, part, skin, unit, raster, alpha);
      continue;
    }
    raster.save();
    if (alpha !== 1) raster.alpha(alpha);
    const rigid = partRigidOf(part, skin);
    if (rigid !== null) {
      // 几何存静息世界：先把静息世界点按主骨 rest → now 摆过去，再进原型单位画。
      raster.translate(rigid.to.x, rigid.to.y);
      raster.rotate((rigid.to.ang - rigid.from.ang) * DEG);
      raster.translate(-rigid.from.x, -rigid.from.y);
    }
    raster.scale(unit);
    const rot = part.rot ?? 0;
    if (rot !== 0) {
      // 绕支点自转：`scale` 之后 translate 仍在原型单位里，正好对上 box / pivot 的坐标
      const [cx, cy] = pivotOf(part);
      raster.translate(cx, cy);
      raster.rotate(rot * DEG);
      raster.translate(-cx, -cy);
    }
    paintFramePart(part, raster, label);
    raster.restore();
  }

  raster.restore();
}

/** 把一份 `proto.json` 变成素材。加载期就把"画不出来的东西"拦掉（D1）：没有 media 加载器就不许有 media 部件，不做占位框——占位框会让一部片子看起来是好的。 */
export function createFig(proto: FigProto): Material {
  const media = proto.parts.find((part) => part.paint.type === 'media');
  if (media !== undefined) {
    throw new Error(
      `原型 "${proto.kind}" 的部件 "${media.id}" 用 media 画法：B1 的解释器拿不到像素。` +
        '素材加载器在 B5（arch-1.6 H2 / arch-2 E12.4）；没有画法就进不了片子，不做占位框。',
    );
  }

  return {
    kind: proto.kind,
    spec: FigSpecSchema,
    // 几何素材没有连续属性 / 事件绑定 / 连续动作包装；骨姿态走实例 pose 轨道。
    properties: {},
    bindings: [],
    actions: [],
    measure(view) {
      const box = measureFig(proto, view.structure);
      const scale = view.scale ?? 1;
      if (scale === 1) return box;
      return { x: round4(box.x * scale), y: round4(box.y * scale), w: round4(box.w * scale), h: round4(box.h * scale) };
    },
    inspect(view) {
      if (proto.bones.length === 0) return [];
      return [{
        id: 'bones',
        label: '骨',
        fields: proto.bones.map((bone) => ({
          key: `pose:${bone.id}`,
          label: bone.name ?? bone.id,
          control: 'boneAngle' as const,
          valuePath: 'state' as const,
          unit: 'deg' as const,
          readOnly: true,
        })),
      }];
    },
    draw(raster, view) {
      drawFig(proto, view.structure, raster, view.at, view.content.text, undefined, view.scale ?? 1, view.rot ?? 0);
    },
  };
}

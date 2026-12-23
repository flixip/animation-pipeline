// code.js 脚手架模板：把一份"编写期 brief"生成合法的程序化素材源码。
//
// 边界（arch-1.6 H5 / arch-7 K6）：
//   - 产物仍是单文件纯 ESM：零 import、自包含、确定性（禁 Date.now / Math.random / document）；
//   - brief 只活在生成时，不是第二份契约；生成后 code.js 就是唯一真源；
//   - draw 仍是自绘黑盒，平台只看导出契约；模板只负责契约壳 + 常用内联 helper + 一套可用的轨道罗盘画法。

const clone = (value) => JSON.parse(JSON.stringify(value));

const DEFAULT_PROPERTIES = [
  { id: 'yaw', label: '偏航（°）', default: -24, min: -180, max: 180, step: 1, unit: 'deg', group: '姿态' },
  { id: 'pitch', label: '俯仰（°）', default: 28, min: -75, max: 75, step: 1, unit: 'deg', group: '姿态' },
  { id: 'zoom', label: '缩放', default: 1, min: 0.6, max: 1.5, step: 0.01, group: '视图' },
  { id: 'spin', label: '轨道转角（°）', default: 0, min: -360, max: 360, step: 1, unit: 'deg', group: '动画' },
  { id: 'glow', label: '辉光', default: 0.65, min: 0, max: 1, step: 0.01, group: '外观' },
];

const DEFAULT_ACTIONS = [{
  id: 'spinPulse',
  label: '轨道甩动',
  dur: 1.6,
  ease: 'inOut',
  mutations: [
    { prop: 'spin', kind: 'add', value: 180 },
    { prop: 'glow', kind: 'pulse', value: 0.25 },
  ],
}];

const DEFAULT_VISUAL = {
  size: 460,
  rings: 4,
  satellites: 3,
  primary: '#56d6ff',
  accent: '#ffb84d',
  violet: '#8a7dff',
};

function propListOf(brief) {
  const raw = brief.properties;
  const base = new Map(DEFAULT_PROPERTIES.map((item) => [item.id, clone(item)]));
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item === null || typeof item !== 'object' || typeof item.id !== 'string') throw new Error('properties[] 每项要有字符串 id');
      const { id, ...rest } = item;
      base.set(id, { ...(base.get(id) ?? { id }), ...rest, id });
    }
  } else if (raw !== null && typeof raw === 'object') {
    for (const [id, rest] of Object.entries(raw)) {
      if (rest === null || typeof rest !== 'object') throw new Error(`properties.${id} 必须是对象`);
      base.set(id, { ...(base.get(id) ?? { id }), ...rest, id });
    }
  } else if (raw !== undefined) {
    throw new Error('properties 必须是数组或 { id: spec } 对象');
  }
  return [...base.values()];
}

function propObjectOf(list) {
  const out = {};
  for (const item of list) {
    const { id, ...rest } = item;
    out[id] = { type: 'number', continuous: true, ...rest };
  }
  return out;
}

function actionListOf(brief, propMap) {
  const raw = brief.actions;
  const list = raw === undefined ? clone(DEFAULT_ACTIONS) : raw;
  if (!Array.isArray(list)) throw new Error('actions 必须是数组');
  return list.map((item, index) => {
    if (item === null || typeof item !== 'object') throw new Error(`actions[${index}] 必须是对象`);
    const id = typeof item.id === 'string' && item.id.trim() !== '' ? item.id.trim() : `action-${index + 1}`;
    const label = typeof item.label === 'string' && item.label.trim() !== '' ? item.label : id;
    const dur = Number.isFinite(item.dur) && item.dur > 0 ? item.dur : 1;
    const mutations = Array.isArray(item.mutations) && item.mutations.length > 0 ? item.mutations : null;
    if (mutations === null) throw new Error(`actions[${index}]（${id}）需要非空 mutations（写明改哪些属性、怎么改）`);
    const writes = [];
    for (const [mi, mut] of mutations.entries()) {
      if (mut === null || typeof mut !== 'object') throw new Error(`actions[${index}].mutations[${mi}] 必须是对象`);
      if (typeof mut.prop !== 'string' || propMap[mut.prop] === undefined) {
        throw new Error(`actions[${index}].mutations[${mi}] 引用了未声明的属性「${String(mut.prop)}」`);
      }
      if (!writes.includes(mut.prop)) writes.push(mut.prop);
    }
    return {
      id, label, dur,
      ease: item.ease === 'linear' ? 'linear' : 'inOut',
      params: Array.isArray(item.params) ? item.params : [],
      mutations,
      writes,
    };
  });
}

function bindingSourceOf(brief, propList, actions) {
  const propMap = Object.fromEntries(propList.map((item) => [item.id, item]));
  const raw = brief.bindings;
  if (Array.isArray(raw)) {
    const blocks = [];
    for (const [index, b] of raw.entries()) {
      if (b === null || typeof b !== 'object') throw new Error(`bindings[${index}] 必须是对象`);
      if (b.event === 'drag') {
        if (b.props === null || typeof b.props !== 'object') throw new Error(`bindings[${index}] 的 drag 需要 props 映射`);
        blocks.push(`    ${JSON.stringify({ event: 'drag', target: 'self', props: b.props })},`);
      } else if (b.event === 'click') {
        if (typeof b.action !== 'string' || b.action === '') throw new Error(`bindings[${index}] 的 click 需要 action id`);
        blocks.push(`    { event: 'click', target: 'self', action: ${JSON.stringify(b.action)} },`);
      } else if (b.event === 'wheel') {
        const prop = typeof b.prop === 'string' ? b.prop : 'zoom';
        const spec = propMap[prop];
        if (spec === undefined) throw new Error(`bindings[${index}] 的 wheel 引用了未声明的属性「${prop}」`);
        const min = Number.isFinite(b.min) ? b.min : (Number.isFinite(spec.min) ? spec.min : 0.5);
        const max = Number.isFinite(b.max) ? b.max : (Number.isFinite(spec.max) ? spec.max : 2);
        const speed = Number.isFinite(b.speed) ? b.speed : 0.0012;
        blocks.push([
          '    {',
          "      event: 'wheel',",
          "      target: 'self',",
          '      apply: (event, ctx) => {',
          `        const current = ctx.props[${JSON.stringify(prop)}];`,
          `        const next = clamp(current - event.deltaY * ${speed}, ${min}, ${max});`,
          `        return { ${JSON.stringify(prop)}: next };`,
          '      },',
          '    },',
        ].join('\n'));
      } else {
        throw new Error(`bindings[${index}].event=${String(b.event)} 不认识：可用 drag / click / wheel`);
      }
    }
    return blocks.join('\n');
  }
  // 自动绑定：常见 yaw/pitch 拖拽 + zoom 滚轮 + 首个动作点击。
  const blocks = [];
  const dragProps = {};
  if (propMap.yaw !== undefined && propMap.yaw.writable !== false) {
    dragProps.yaw = { scale: 0.55, axis: 'x', ...(propMap.yaw.min === undefined ? {} : { min: propMap.yaw.min }), ...(propMap.yaw.max === undefined ? {} : { max: propMap.yaw.max }) };
  }
  if (propMap.pitch !== undefined && propMap.pitch.writable !== false) {
    dragProps.pitch = { scale: 0.35, axis: 'y', ...(propMap.pitch.min === undefined ? {} : { min: propMap.pitch.min }), ...(propMap.pitch.max === undefined ? {} : { max: propMap.pitch.max }) };
  }
  if (Object.keys(dragProps).length > 0) {
    blocks.push(`    ${JSON.stringify({ event: 'drag', target: 'self', props: dragProps })},`);
  }
  if (propMap.zoom !== undefined && propMap.zoom.writable !== false) {
    const min = Number.isFinite(propMap.zoom.min) ? propMap.zoom.min : 0.5;
    const max = Number.isFinite(propMap.zoom.max) ? propMap.zoom.max : 2;
    blocks.push([
      '    {',
      "      event: 'wheel',",
      "      target: 'self',",
      '      apply: (event, ctx) => {',
      '        const current = ctx.props.zoom;',
      `        const next = clamp(current - event.deltaY * 0.0012, ${min}, ${max});`,
      '        return { zoom: next };',
      '      },',
      '    },',
    ].join('\n'));
  }
  if (actions.length > 0) {
    blocks.push(`    { event: 'click', target: 'self', action: ${JSON.stringify(actions[0].id)} },`);
  }
  return blocks.join('\n');
}

function exprBodyOf(action) {
  const lines = [];
  lines.push(action.ease === 'linear' ? '        const e = t;' : '        const e = 0.5 - 0.5 * Math.cos(Math.PI * t);');
  const refs = [];
  for (const mut of action.mutations) {
    if (mut.param !== undefined) {
      const paramSpec = action.params.find((p) => p.id === mut.param);
      if (paramSpec === undefined) throw new Error(`动作「${action.id}」引用了未声明的参数「${String(mut.param)}」`);
      if (!refs.includes(mut.param)) {
        refs.push(mut.param);
        const fallback = typeof paramSpec.default === 'number' ? paramSpec.default : 0;
        lines.push(`        const p_${mut.param} = params && Number.isFinite(params[${JSON.stringify(mut.param)}]) ? params[${JSON.stringify(mut.param)}] : ${fallback};`);
      }
    }
  }
  const out = [];
  for (const mut of action.mutations) {
    const prop = mut.prop;
    const kind = mut.kind ?? 'set';
    const fallback = mut.default ?? 0;
    const base = `(base[${JSON.stringify(prop)}] ?? ${fallback})`;
    let value;
    if (mut.param !== undefined) value = `p_${mut.param}`;
    else if (typeof mut.value === 'number' && Number.isFinite(mut.value)) value = String(mut.value);
    else throw new Error(`动作「${action.id}」的 mutations 里「${prop}」需要数字 value 或 param`);
    if (kind === 'add') out.push(`          ${JSON.stringify(prop)}: ${base} + (${value}) * e,`);
    else if (kind === 'set') out.push(`          ${JSON.stringify(prop)}: ${base} + ((${value}) - ${base}) * e,`);
    else if (kind === 'mul') out.push(`          ${JSON.stringify(prop)}: ${base} * (1 + ((${value}) - 1) * e),`);
    else if (kind === 'pulse') out.push(`          ${JSON.stringify(prop)}: ${base} + (${value}) * Math.sin(Math.PI * t),`);
    else throw new Error(`动作「${action.id}」的 mutation kind=${String(kind)} 不认识：可用 add / set / mul / pulse`);
  }
  return [
    ...lines,
    '        return {',
    ...out,
    '        };',
  ].join('\n');
}

function actionsSourceOf(actions) {
  if (actions.length === 0) return '  actions: [],';
  const blocks = actions.map((action) => [
    '    {',
    `      id: ${JSON.stringify(action.id)},`,
    `      label: ${JSON.stringify(action.label)},`,
    `      dur: ${action.dur},`,
    '      lockDur: false,',
    ...(action.params.length === 0 ? [] : [
      '      params: [',
      ...action.params.map((p) => `        ${JSON.stringify(p)},`),
      '      ],',
    ]),
    `      writes: ${JSON.stringify(action.writes)},`,
    '      expr: (t, base, params) => {',
    exprBodyOf(action),
    '      },',
    '    },',
  ].join('\n'));
  return ['  actions: [', ...blocks, '  ],'].join('\n');
}

function visualOf(brief) {
  const raw = brief.visual !== null && typeof brief.visual === 'object' ? brief.visual : {};
  const out = { ...DEFAULT_VISUAL };
  for (const key of Object.keys(DEFAULT_VISUAL)) {
    if (raw[key] !== undefined) out[key] = raw[key];
  }
  return out;
}

function drawTemplate() {
  return `  measure(_box, spec) {
    const side = Math.max(120, Number(spec.size) || ${DEFAULT_VISUAL.size}) * 1.04;
    return { x: -side / 2, y: -side / 2, w: side, h: side };
  },

  draw(raster, _box, spec, ctx) {
    const size = Math.max(120, Number(spec.size) || ${DEFAULT_VISUAL.size});
    const rings = Math.max(2, Math.min(6, Math.round(Number(spec.rings) || ${DEFAULT_VISUAL.rings})));
    const satellites = Math.max(1, Math.min(6, Math.round(Number(spec.satellites) || ${DEFAULT_VISUAL.satellites})));
    const props = ctx && ctx.props ? ctx.props : {};
    const time = ctx && Number.isFinite(ctx.time) ? ctx.time : 0;
    const yaw = toRad(propVal(props, 'yaw', ${DEFAULT_PROPERTIES[0].default}));
    const pitch = toRad(propVal(props, 'pitch', ${DEFAULT_PROPERTIES[1].default}));
    const zoom = propVal(props, 'zoom', ${DEFAULT_PROPERTIES[2].default});
    const spin = propVal(props, 'spin', ${DEFAULT_PROPERTIES[3].default});
    const glow = propVal(props, 'glow', ${DEFAULT_PROPERTIES[4].default});
    const primary = parseHex(spec.primary, [86, 214, 255]);
    const accent = parseHex(spec.accent, [255, 184, 77]);
    const violet = parseHex(spec.violet, [138, 125, 255]);
    const shimmer = 0.5 + 0.5 * Math.sin(time * 1.7);
    const baseR = size * 0.3 * zoom;
    const coreR = size * 0.052 * zoom;
    const dist = size * 3.4;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const project = (x, y, z) => {
      const x1 = x * cy + z * sy;
      const z1 = -x * sy + z * cy;
      const y1 = y * cp - z1 * sp;
      const z2 = y * sp + z1 * cp;
      const f = dist / Math.max(dist * 0.4, dist - z2);
      return { x: x1 * f, y: y1 * f, z: z2 };
    };
    const ringRadius = (index) => baseR * (0.34 + 0.66 * (index / (rings - 1)));

    // 轨道圆环：外环实线偏暖，内环虚线偏冷；glow 与 time 只调制透明度和轻微呼吸。
    for (let i = 0; i < rings; i += 1) {
      const r = ringRadius(i);
      let d = '';
      for (let k = 0; k <= 64; k += 1) {
        const a = (k / 64) * Math.PI * 2;
        const pt = project(Math.cos(a) * r, Math.sin(a) * r, 0);
        d += (k === 0 ? 'M' : 'L') + pt.x.toFixed(2) + ' ' + pt.y.toFixed(2) + ' ';
      }
      const outer = i === rings - 1;
      const alpha = (outer ? 0.58 : 0.34 - i * 0.03) * (0.78 + 0.22 * glow) * (0.92 + 0.08 * shimmer);
      const paint = { stroke: rgba(outer ? accent : primary, alpha), lineWidth: outer ? 2.4 : 1.2 };
      if (!outer) paint.dash = [5, 7];
      raster.path(d + 'Z', paint);
    }

    // 放射刻度与内层扫描弧。
    for (let k = 0; k < 12; k += 1) {
      const a = (k / 12) * Math.PI * 2 + toRad(spin * 0.15);
      const inner = project(Math.cos(a) * baseR * 0.5, Math.sin(a) * baseR * 0.5, 0);
      const outer = project(Math.cos(a) * baseR * 1.04, Math.sin(a) * baseR * 1.04, 0);
      raster.path('M ' + inner.x.toFixed(2) + ' ' + inner.y.toFixed(2) + ' L ' + outer.x.toFixed(2) + ' ' + outer.y.toFixed(2), {
        stroke: rgba(primary, 0.16 + glow * 0.14),
        lineWidth: 1,
      });
    }

    ${orbitDetailsTemplate()}`;
}

function orbitDetailsTemplate() {
  return `// 中心核与光晕。
    raster.path(circlePath(coreR * 2.6), { fill: rgba(primary, 0.05 + 0.09 * glow * (0.7 + 0.3 * shimmer)) });
    raster.path(circlePath(coreR * 1.55), { fill: rgba(violet, 0.12 + 0.16 * glow) });
    raster.path(circlePath(coreR), { fill: rgba(primary, 0.58 + 0.3 * glow), stroke: rgba(accent, 0.7), lineWidth: 1.5 });
    raster.path(circlePath(coreR * 0.42), { fill: 'rgba(255, 255, 255, 0.92)' });

    // 卫星与拖尾：spin 决定轨道相位，sats 沿不同环分布；尾迹长度跟随 glow。
    for (let s = 0; s < satellites; s += 1) {
      const ringIndex = Math.min(rings - 1, 1 + (s % Math.max(1, rings - 1)));
      const r = ringRadius(ringIndex);
      const phase = toRad(spin + (s * 360) / satellites + 18);
      const rgb = s % 2 === 0 ? accent : primary;
      const trail = 8;
      for (let k = trail; k >= 0; k -= 1) {
        const a = phase - k * 0.1;
        const pt = project(Math.cos(a) * r, Math.sin(a) * r, 0);
        const head = k === 0;
        const alpha = head ? 0.95 : 0.26 * (1 - k / (trail + 1)) * (0.6 + 0.4 * glow);
        const radius = size * 0.019 * zoom * (head ? 1.25 * (0.9 + 0.2 * shimmer) : 0.62);
        raster.save();
        raster.translate(pt.x, pt.y);
        raster.path(circlePath(radius), { fill: rgba(rgb, alpha) });
        raster.restore();
      }
    }
  },
`;
}

export function generateCodeSource(brief) {
  if (brief === null || typeof brief !== 'object') throw new Error('brief 必须是对象');
  if (typeof brief.kind !== 'string' || brief.kind.trim() === '') throw new Error('brief.kind 不能为空');
  const kind = brief.kind.trim();
  const propList = propListOf(brief);
  const propObject = propObjectOf(propList);
  const actions = actionListOf(brief, propObject);
  const bindings = bindingSourceOf(brief, propList, actions);
  const visual = visualOf(brief);
  const title = typeof brief.title === 'string' && brief.title.trim() !== '' ? brief.title.trim() : kind;
  const propertiesSource = JSON.stringify(propObject, null, 2).split('\n').map((line, i) => (i === 0 ? line : `  ${line}`)).join('\n');
  const specSource = JSON.stringify(visual, null, 2).split('\n').map((line, i) => (i === 0 ? line : `  ${line}`)).join('\n');
  const actionSource = actionsSourceOf(actions);
  return `// ${kind} · ${title}
// 由 tools/scaffold-code.mjs 生成（template: orbital）。生成后 code.js 是唯一真源：
// 可以直接改这里的契约声明与 draw；不要再改 brief 或期望脚手架反复覆盖本文件。
const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
const toRad = (deg) => (deg * Math.PI) / 180;
const propVal = (props, key, fallback) => {
  const value = props[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
};
const parseHex = (value, fallback) => {
  const text = typeof value === 'string' ? value.trim() : '';
  const match = /^#([0-9a-fA-F]{6})$/.exec(text);
  if (match === null) return fallback;
  const n = parseInt(match[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgba = (rgb, alpha) => {
  const a = clamp(alpha, 0, 1).toFixed(3);
  return 'rgba(' + rgb[0] + ', ' + rgb[1] + ', ' + rgb[2] + ', ' + a + ')';
};
const circlePath = (r) => (
  'M ' + r.toFixed(2) + ' 0 A ' + r.toFixed(2) + ' ' + r.toFixed(2) + ' 0 1 1 ' + (-r).toFixed(2) + ' 0 ' +
  'A ' + r.toFixed(2) + ' ' + r.toFixed(2) + ' 0 1 1 ' + r.toFixed(2) + ' 0 Z'
);

export default {
  spec: ${specSource},

  properties: ${propertiesSource},

  bindings: [
${bindings}
  ],

${actionSource}

${drawTemplate()}};
`;
}

export { DEFAULT_PROPERTIES, DEFAULT_VISUAL, DEFAULT_ACTIONS };
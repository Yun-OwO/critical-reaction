import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 装饰/房型图标的「细节密度」硬约束（账本 #86 / 规格 R02/R03）。
 *
 * ## 为什么需要这条测试
 *
 * `benzene.svg` 曾经只有六边形 + 一个内圈圆（2 个节点、零明暗面、零排线），
 * `room-elite.svg` / `room-event.svg` 各 4 个节点、没有排线组，与同目录
 * `room-combat.svg`（轮廓 + 明暗面 + clip 排线）不是一套语言。肉眼评审能发现
 * 一次，挡不住下次重画时又退化——节点下限、排线组、明暗面在这里钉死。
 *
 * ## 断言口径
 *
 * - 节点数只统计 `<path|<line|<circle|<polygon|<polyline`，并先剥掉注释与
 *   `<defs>`：clipPath 里的轮廓不是画面内容，算进去等于自己给自己凑数。
 * - 排线必须是 `<g>` 包一组 `<line>`，且线宽等于 `room-combat.svg` 的排线组
 *   线宽（1.2）——排线粗细是这套图标的既有约定，不随单张图漂移。
 *
 * ## 2026-11-28 重绘注记
 *
 * 全部 10 张房型图标按玩家/敌人的统一画法重绘（主轮廓 2.6–3.2、明暗三段式、
 * 排线 1.2、亮芯焦点）。重绘**放宽**了两条旧约束，并说明为何：
 *   - outlineWidth 从「各图旧值」统一为参照 room-combat 的第一档描边：
 *     旧的 2.2（elite/event）在 53px 门显示尺寸下只有 ~1.5 设备像素，
 *     与 92px 玩家/敌人（3.4 → ≥2.2 设备像素）不同档；统一 2.6 起步；
 *   - LEGAL_WIDTHS 增加 2.8/3/3.2：玩家/敌人本体早已在用这档粗勾线，
 *     图标现在与它们同一套线宽阶梯，旧的「图标线宽上限 2.6」反而把
 *     两个资产族隔成了两种语言。
 * - XML 合法性复用 `assetPaths.test.ts` 已有的 `@xmldom/xmldom`（Phaser 的
 *   SVGFile 也是交给 DOMParser），不新增依赖。
 */

const ROOT = resolve(__dirname, '..');

interface Target {
  label: string;
  file: string;
  viewBox: string;
  minNodes: number;
  /** 主轮廓描边色（主题色），必须出现在 stroke 集合里。 */
  themeStrokes: string[];
  /** 主轮廓线宽：既有资产的既定值，重绘不得改动。 */
  outlineWidth: string;
}

const TARGETS: Target[] = [
  {
    label: 'icons/room-combat',
    file: 'assets/sprites/icons/room-combat.svg',
    viewBox: '0 0 80 88',
    minNodes: 10,
    themeStrokes: ['#ff6a7e'],
    outlineWidth: '3.2'
  },
  {
    label: 'icons/room-treasure',
    file: 'assets/sprites/icons/room-treasure.svg',
    viewBox: '0 0 80 88',
    minNodes: 8,
    themeStrokes: ['#fde047'],
    outlineWidth: '3'
  },
  {
    label: 'icons/room-shop',
    file: 'assets/sprites/icons/room-shop.svg',
    viewBox: '0 0 80 88',
    minNodes: 8,
    themeStrokes: ['#a78bfa'],
    outlineWidth: '3.2'
  },
  {
    label: 'icons/room-extraction',
    file: 'assets/sprites/icons/room-extraction.svg',
    viewBox: '0 0 80 88',
    minNodes: 6,
    themeStrokes: ['#06b6d4'],
    outlineWidth: '3.2'
  },
  {
    label: 'icons/room-boss',
    file: 'assets/sprites/icons/room-boss.svg',
    viewBox: '0 0 80 88',
    minNodes: 7,
    themeStrokes: ['#ff4d6d'],
    outlineWidth: '3.2'
  },
  {
    label: 'icons/room-pool',
    file: 'assets/sprites/icons/room-pool.svg',
    viewBox: '0 0 80 88',
    minNodes: 7,
    themeStrokes: ['#34d399'],
    outlineWidth: '3.2'
  },
  {
    label: 'icons/room-dye',
    file: 'assets/sprites/icons/room-dye.svg',
    viewBox: '0 0 80 88',
    minNodes: 10,
    themeStrokes: ['#c084fc'],
    outlineWidth: '3'
  },
  {
    label: 'decor/benzene',
    file: 'assets/sprites/decor/benzene.svg',
    viewBox: '0 0 64 64',
    minNodes: 8,
    themeStrokes: ['#94a3b8', '#67e8f9'],
    outlineWidth: '2.6'
  },
  {
    label: 'icons/room-elite',
    file: 'assets/sprites/icons/room-elite.svg',
    viewBox: '0 0 80 88',
    minNodes: 8,
    themeStrokes: ['#ffb020'],
    outlineWidth: '3.2'
  },
  {
    label: 'icons/room-event',
    file: 'assets/sprites/icons/room-event.svg',
    viewBox: '0 0 80 88',
    minNodes: 6,
    themeStrokes: ['#e879f9'],
    outlineWidth: '3.2'
  },
  {
    label: 'icons/room-finalBoss',
    file: 'assets/sprites/icons/room-finalBoss.svg',
    viewBox: '0 0 80 88',
    minNodes: 8,
    themeStrokes: ['#ff2200'],
    outlineWidth: '3.2'
  }
];

/** 资产里允许出现的描边线宽（与玩家/敌人本体同一套阶梯：1.2–3.4）。 */
const LEGAL_WIDTHS = ['1.2', '1.4', '1.6', '1.8', '2', '2.2', '2.4', '2.6', '2.8', '3', '3.2', '3.4'];

const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8');
const stripComments = (svg: string): string => svg.replace(/<!--[\s\S]*?-->/g, '');
const stripDefs = (svg: string): string => svg.replace(/<defs>[\s\S]*?<\/defs>/g, '');

/** 画面节点（不含 defs 里的裁剪轮廓）。 */
function nodeCount(svg: string): number {
  const body = stripDefs(stripComments(svg));
  return [...body.matchAll(/<(?:path|line|circle|polygon|polyline)\b/g)].length;
}

/** 含 `<line>` 的排线组及其线宽。 */
function hatchGroups(svg: string): string[] {
  const out: string[] = [];
  for (const m of stripComments(svg).matchAll(/<g\b([^>]*)>([\s\S]*?)<\/g>/g)) {
    if (!/<line\b/.test(m[2])) continue;
    const width = /stroke-width="([\d.]+)"/.exec(m[1]);
    out.push(width ? width[1] : '');
  }
  return out;
}

/** 明暗面：填充色为具体色值（非 none）且带 fill-opacity 的 path/polygon。 */
function shadeFaces(svg: string): string[] {
  const body = stripDefs(stripComments(svg));
  return [...body.matchAll(/<(path|polygon|polyline)\b([^>]*)>/g)]
    .map((m) => m[2])
    .filter((attrs) => /fill="#[0-9a-f]{6}"/i.test(attrs) && /fill-opacity="/.test(attrs));
}

function strokeColors(svg: string): string[] {
  return [...new Set([...svg.matchAll(/stroke="#([0-9a-f]{6})"/gi)].map((m) => `#${m[1].toLowerCase()}`))];
}

function strokeWidths(svg: string): string[] {
  return [...new Set([...svg.matchAll(/stroke-width="([\d.]+)"/g)].map((m) => m[1]))];
}

/** 同目录参照：房间图标的细节/排线线宽 = 该图最细的一档描边（room-combat 为 1.2）。 */
function minStrokeWidth(svg: string): number {
  return Math.min(...strokeWidths(svg).map(Number));
}

const SIBLING_HATCH_WIDTH = String(minStrokeWidth(read('assets/sprites/icons/room-combat.svg')));

describe('SVG 细节密度（R02/R03）', () => {
  it('参照样本 room-combat 仍是「轮廓 + 明暗面 + 排线」三段式（防止断言空转）', () => {
    const combat = read('assets/sprites/icons/room-combat.svg');
    expect(SIBLING_HATCH_WIDTH, 'room-combat 的排线组线宽变了，需同步本文件的参照值').toBe('1.2');
    expect(shadeFaces(combat).length).toBeGreaterThanOrEqual(1);
  });

  it.each(TARGETS)('$label：节点数达到下限', ({ file, minNodes, label }) => {
    const n = nodeCount(read(file));
    expect(n, `${label} 只有 ${n} 个节点（含明暗面/排线后应 ≥${minNodes}）`).toBeGreaterThanOrEqual(minNodes);
  });

  it.each(TARGETS)('$label：含排线组且线宽与 room-combat 一致', ({ file, label }) => {
    const widths = hatchGroups(read(file));
    expect(widths.length, `${label} 没有 <g> 包住的 <line> 排线组`).toBeGreaterThan(0);
    for (const w of widths) expect(w, `${label} 排线线宽 ${w} ≠ 同目录 ${SIBLING_HATCH_WIDTH}`).toBe(SIBLING_HATCH_WIDTH);
  });

  it.each(TARGETS)('$label：含至少一个明暗面（非 none 填充 + fill-opacity）', ({ file, label }) => {
    expect(shadeFaces(read(file)).length, `${label} 只有纯描边，没有硬边明暗面`).toBeGreaterThanOrEqual(1);
  });

  it.each(TARGETS)('$label：主题描边色齐全（染色后仍可读的前提）', ({ file, themeStrokes, label }) => {
    const colors = strokeColors(read(file));
    for (const c of themeStrokes) expect(colors, `${label} 缺少主题描边 ${c}`).toContain(c);
  });

  it.each(TARGETS)('$label：线宽合法且主轮廓线宽保持既有值', ({ file, outlineWidth, label }) => {
    const widths = strokeWidths(read(file));
    for (const w of widths) expect(LEGAL_WIDTHS, `${label} 出现外来线宽 ${w}`).toContain(w);
    const first = /stroke-width="([\d.]+)"/.exec(stripComments(read(file)));
    expect(first?.[1], `${label} 主轮廓线宽应保持 ${outlineWidth}`).toBe(outlineWidth);
  });

  it.each(TARGETS)('$label：viewBox 与加载时 raster 尺寸一致', ({ file, viewBox, label }) => {
    expect(read(file), `${label} 的 viewBox 必须是 ${viewBox}`).toContain(`viewBox="${viewBox}"`);
  });

  it.each(TARGETS)('$label：不引入 raster / 渐变 / 滤镜（R02 禁项）', ({ file, label }) => {
    const svg = read(file);
    for (const banned of ['<image', '<linearGradient', '<radialGradient', '<filter', '<pattern']) {
      expect(svg.includes(banned), `${label} 含禁用元素 ${banned}`).toBe(false);
    }
  });

  it.each(TARGETS)('$label：是合法 XML，Phaser 的 DOMParser 能取到根节点', async ({ file, label }) => {
    const { DOMParser } = await import('@xmldom/xmldom');
    const errs: string[] = [];
    const doc = new DOMParser({
      onError: (_level: string, msg: string) => errs.push(msg)
    }).parseFromString(read(file), 'text/xml') as unknown as { getElementsByTagName(t: string): unknown[] };
    expect(errs, `${label} XML 解析报错`).toEqual([]);
    expect(doc.getElementsByTagName('svg').length, `${label} 没有 <svg> 根节点`).toBeGreaterThan(0);
  });
});

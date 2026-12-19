/**
 * 移动端字号可读性（规格 G2 · 真机反馈修复）
 *
 * 用户反馈「字体在移动端显示得非常小，几乎看不清楚」。
 * 根因不是设计字号偏小，而是**下限约束用错了单位**：
 * 原 `MIN_READABLE_CSS = 11` 按 CSS 像素设下限，而真机 density=440，
 * 11 CSS px 只有 0.67 物理毫米 —— 不到舒适下限（2mm）的三分之一。
 * 又因它是下限，所有分辨率都卡在 0.67mm，表现为「怎么调都一样小」。
 *
 * 这些断言锁死「按物理尺寸判定」，防止回退到按 CSS px。
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getEffectiveVisualQuality, getVisualProfile, setVisualQuality } from '../src/game/visual/quality';
import { hudStackedLineY } from '../src/game/visual/hudSpace';
import {
  MIN_READABLE_MM,
  BASE_FONT_DESIGN,
  MAX_MOBILE_FONT_SCALE,
  computeFontScale,
  computeGeometryScale,
  minReadableCssPx,
  estimatePpi,
  cssPerUnit,
  currentViewportMetrics,
  type ViewportMetrics
} from '../src/game/ui/uiScale';

/** 真机：Xiaomi 12S，2400×1080 CSS，density 440 → dpr 2.75。 */
const DEVICE: ViewportMetrics = {
  width: 1080, height: 2400, cssWidth: 1080, cssHeight: 2400, touch: true, dpr: 2.75
};

/** 把最终字号换算成物理毫米（可读性判定的唯一可信单位）。 */
function physicalMm(m: ViewportMetrics, designPx = BASE_FONT_DESIGN): number {
  const scale = computeFontScale(m);
  const per = cssPerUnit(m);
  const cssPx = designPx * scale * per;
  const dpr = m.dpr ?? 1;
  const ppi = m.ppi ?? dpr * 96;
  return (cssPx * dpr / ppi) * 25.4;
}

describe('移动端字号：按物理尺寸判定', () => {
  it('真机上的基准字号达到可读线（回归：此前只有 0.67mm）', () => {
    const mm = physicalMm(DEVICE);
    expect(mm, `实际 ${mm.toFixed(2)}mm`).toBeGreaterThanOrEqual(MIN_READABLE_MM * 0.95);
  });

  it('换算链正确：CSS px 目标 = 物理英寸 × 估算 PPI', () => {
    // 单位链：mm → 英寸 → 物理px → ÷dpr → CSS px
    const css = minReadableCssPx(DEVICE);
    const ppi = estimatePpi(DEVICE);
    const expectCss = ((MIN_READABLE_MM / 25.4) * ppi) / (DEVICE.dpr ?? 1);
    expect(css).toBeCloseTo(expectCss, 4);
  });

  it('PPI 按屏幕对角线估算，而非 dpr×96（后者会低估 4 倍以上）', () => {
    // 真机 density=440：dpr×96 → 264；按对角线 → 约 1149。
    // 用 264 会把字号算成 0.53mm（不可读），这是「怎么调都小」的根因之一。
    const ppi = estimatePpi(DEVICE);
    expect(ppi).toBeGreaterThan((DEVICE.dpr ?? 1) * 96 * 2);
  });

  it('无 CSS 尺寸时退回 dpr×96，不崩', () => {
    const m = { width: 1080, height: 2400, cssWidth: 0, cssHeight: 0, touch: true, dpr: 2.75 };
    expect(estimatePpi(m)).toBeCloseTo(2.75 * 96, 6);
  });

  it('CSS px 目标高于旧的下限 11（说明按物理尺寸算确实需要更大）', () => {
    expect(minReadableCssPx(DEVICE)).toBeGreaterThan(11);
  });

  it('2026-12-08 取消硬下限：低 PPI 上按物理换算，不再夹到 11px', () => {
    // 用户口径：「11 CSS px 距离观感下限还有空间，硬下限反而让字号层级失真」。
    // 96ppi / dpr1 下 2mm ≈ 7.56 CSS px —— 旧实现会夹成 11，现在如实返回。
    const low: ViewportMetrics = { ...DEVICE, ppi: 96, dpr: 1 };
    expect(minReadableCssPx(low)).toBeCloseTo((MIN_READABLE_MM / 25.4) * 96, 4);
    expect(minReadableCssPx(low)).toBeLessThan(11);
  });
});

describe('移动端字号：缩放行为正确', () => {
  it('触屏端放大到上限附近（说明下限在起作用）', () => {
    const s = computeFontScale(DEVICE);
    expect(s).toBeGreaterThan(1);
    expect(s).toBeLessThanOrEqual(MAX_MOBILE_FONT_SCALE);
  });

  it('桌面端不叠加可读性补偿（字号缩放严格等于几何缩放）', () => {
    // 语义变化说明（2026-10-30）：
    // 旧断言是「<= 1」，但那是在几何缩放上限被钉在 1 的年代成立的。
    // 现在几何缩放按画布长边 / 1920 计算（1:1 渲染时控件才不会变小），
    // 桌面端长边 2400 的画布上 base 就是 1.25 —— 这是**几何**需要，不是字号补偿。
    // 真正要锁的不变量是：非触屏不做可读性放大，即 fontScale 恒等于 geometryScale。
    const desktop: ViewportMetrics = { ...DEVICE, touch: false };
    expect(computeFontScale(desktop)).toBeCloseTo(computeGeometryScale(desktop), 6);
  });

  it('各种分辨率下都至少达到可读线', () => {
    for (const [w, h] of [[1080, 2400], [960, 2133], [900, 2000], [800, 1778], [720, 1600]]) {
      const m: ViewportMetrics = { width: w, height: h, cssWidth: 1080, cssHeight: 2400, touch: true, dpr: 2.75 };
      expect(physicalMm(m), `${w}x${h}`).toBeGreaterThanOrEqual(MIN_READABLE_MM * 0.95);
    }
  });

  it('缩放恒在合法区间内', () => {
    for (const [w, h] of [[540, 1200], [1080, 2400], [1920, 1080]]) {
      const m: ViewportMetrics = { width: w, height: h, cssWidth: 1080, cssHeight: 2400, touch: true, dpr: 2.75 };
      const s = computeFontScale(m);
      expect(s).toBeGreaterThanOrEqual(0.5);
      expect(s).toBeLessThanOrEqual(MAX_MOBILE_FONT_SCALE);
    }
  });
});

describe('ViewportMetrics 携带 dpr', () => {
  it('currentViewportMetrics 读出 dpr（否则只能按 96dpi 估，会低估需求）', () => {
    const m = currentViewportMetrics(1080, 2400, true);
    // node 桩环境下无真实 devicePixelRatio，退回 1 也可接受；关键是字段存在
    expect(typeof m.dpr).toBe('number');
    expect(m.dpr).toBeGreaterThan(0);
  });

  it('缺 dpr 时不崩，按 1 处理', () => {
    const m: ViewportMetrics = { width: 1080, height: 2400, cssWidth: 1080, cssHeight: 2400, touch: true };
    expect(() => computeFontScale(m)).not.toThrow();
    expect(() => minReadableCssPx(m)).not.toThrow();
  });
});
describe('移动端字号：赋值顺序与覆盖范围（真机回归）', () => {
  const lobby = readFileSync(resolve(__dirname, '..', 'src/game/scenes/LobbyScene.ts'), 'utf8');

  it('缩放必须在创建任何文本之前算好', () => {
    // 真实缺陷：computeScales 原先在 createInteractionPoints() **之后**才赋值，
    // 于是交互点标签读到初始值 fs=1，字号补偿对它们完全不生效——
    // 表现为「别的字变大了、地上的标签还是很小」。
    const idxScales = lobby.indexOf('this.computeScales()');
    const idxPoints = lobby.indexOf('this.createInteractionPoints()');
    expect(idxScales).toBeGreaterThan(-1);
    expect(idxPoints).toBeGreaterThan(-1);
    expect(idxScales, 'computeScales 必须先于 createInteractionPoints').toBeLessThan(idxPoints);
  });


  // 教程已迁移 DOM，CSS 实际字号与边界由 tools/ui-readability-regression.mjs 检查。

});

/**
 * 装置标签（Stations.ts）的世界内文字必须走缩放契约。
 *
 * 为什么选「源码级断言」而不是「真机物理 mm 断言」：
 *   - 本文件已有真机物理 mm 断言，但那是对**纯函数** computeFontScale 的；
 *     Stations.ts 的 label 不是纯函数（它读 scene.scale / isTouchDevice，依赖
 *     与 GameScene/UIScene 完全相同的取法），在测试环境里无法稳定复现真机 dpr。
 *   - 该契约的真正风险是「某次重构又写回裸固定像素」，这类回归用**源码扫描**
 *     检测最稳定：它不依赖运行时状态，也不依赖渲染器，改坏了立刻红。
 *   - 同时保留「含 computeFontScale」这一正向断言，防止用别的常量缩放
 *     （例如把 15 直接乘到 wordWrapWidth 上）顶替契约。
 */
describe('装置标签：世界内文字走屏幕字号自适应契约', () => {
  const stations = readFileSync(resolve(__dirname, '..', 'src/game/visual/Stations.ts'), 'utf8');

  it('标签 fontSize 不再是裸固定像素', () => {
    // 裸写死的固定像素（'15px' / '16px' 等）在本文件里只允许出现在非文字场景，
    // 且必须被注释说明为何例外。这里抓的是**标签创建处**的裸值。
    const bare = stations.match(/fontSize:\s*'\d+px'/g);
    expect(bare, `裸固定像素：${bare}`).toBeNull();
  });

  it('字号按屏幕 CSS px 自适应，并受物理可读下限约束', () => {
    // 2026-11-28 用户要求「字号自适应，我的设备上大概 12~13px」：
    // 站名不再用「设计基准 × fontScale」直接算 Phaser 字号，而是先声明
    // 「屏幕上希望多大（CSS px）」再用 designPxForCssPx 反算当前分辨率下的字号。
    // 留一个物理可读下限 minReadableCssPx()，避免高 PPI 小屏为 12px 把字压到不可读。
    const pattern = /currentViewportMetrics\(\s*scene\.scale\.width/;
    expect(stations, 'Stations 未读取当前视口指标').toMatch(pattern);
    expect(stations, '未使用 designPxForCssPx 反算设计字号').toMatch(/designPxForCssPx\(/);
    expect(stations, '未使用 minReadableCssPx 物理下限').toMatch(/minReadableCssPx\(/);
    expect(stations, '标签 fontSize 不是 labelPx（自适应结果）').toMatch(/fontSize:\s*`\$\{labelPx\}px`/);
    expect(stations, '屏幕目标字号表缺失（门 13 / 终端 12.5 / 罐箱台座 12）').toMatch(
      /gate: 13, basin: 13, stall: 13,\s*rect: 12\.5,\s*circle: 12, crate: 12, plinth: 12,/,
    );
  });

  it('限宽不随字号缩放（防窄屏标签顶出屏幕）', () => {
    // setWordWrapWidth 的实参必须是 CSS 语义宽度，不能被 fs 乘过；
    // 一旦写成 `Math.max(180, width * 3) * fs`，手持窄屏上标签会重新出屏。
    const m = stations.match(/setWordWrapWidth\(([^;]+)\)/);
    expect(m, 'setWordWrapWidth 调用缺失').toBeTruthy();
    expect(m![1], `限宽实参：${m![1]}`).not.toMatch(/labelPx/);
  });
});

/**
 * 大厅装置标签（LobbyScene.createInteractionPoints）的世界内文字同样只走字号缩放。
 *
 * 真实缺陷：该处曾用 `16 * this.uiScale` 覆盖 createStation 已按 computeFontScale
 * 设好的字号——几何缩放被拿来定字号，触屏可读性下限被绕过。契约要求 fontSize
 * 走 computeFontScale、uiScale 只管布局（见 src/game/ui/uiScale.ts 的注释）。
 *
 * 这里用源码扫描而不是运行时断言：LobbyScene 依赖 Phaser 场景与真机 dpr，
 * 在 vitest 里无法稳定复现；而「某次重构又写回 this.uiScale」正是源码级回归。
 */
describe('大厅装置标签：世界内文字走字号缩放契约', () => {
  const lobbyScene = readFileSync(resolve(__dirname, '..', 'src/game/scenes/LobbyScene.ts'), 'utf8');

  it('字号缩放取自 computeFontScale，与 GameScene/Stations 同源', () => {
    expect(lobbyScene, 'LobbyScene 未使用 computeFontScale').toMatch(/computeFontScale\(/);
    expect(
      lobbyScene,
      'fontScale 字段未由 computeFontScale 赋值',
    ).toMatch(/this\.fontScale\s*=\s*computeFontScale\(/);
  });

  it('装置标签字号不再用裸 uiScale，且保留基准常量 16', () => {
    const m = lobbyScene.match(/station\.label\.setFontSize\(([^;]+)\)/);
    expect(m, 'station.label.setFontSize 调用缺失').toBeTruthy();
    expect(m![1], `装置标签字号实参：${m![1]}`).not.toMatch(/this\.uiScale/);
    expect(m![1], '基准字号 16 丢失或缩放来源被换掉').toMatch(/Math\.round\(\s*16\s*\*\s*this\.fontScale\s*\)/);
  });
});

/**
 * 大厅 HUD 三处文字（底部交互提示 / 左上场景名 / 操作说明）同样只走字号缩放。
 *
 * 真实缺陷（#78 reviewer 审出）：这三处 fontSize 仍用 `n * this.uiScale` 定，
 * 而 uiScale 按契约只管布局（间距、hudPlacement 坐标），触屏可读性下限
 * （computeFontScale 的物理 mm 补偿）对它们完全不生效。桌面非触屏时
 * fontScale === uiScale，改后逐像素等价；触屏下字号才真正放大。
 */
describe('大厅 HUD：字号走 fontScale、布局仍走 uiScale', () => {
  const lobbyScene = readFileSync(resolve(__dirname, '..', 'src/game/scenes/LobbyScene.ts'), 'utf8');

  it('所有 fontSize 实参都不含 this.uiScale', () => {
    const sizes = lobbyScene.match(/fontSize:\s*`[^`]*`/g) ?? [];
    // 不锁调用数：新增 HUD 字号是合法的，只要它同样走 fontScale 即可（#80 reviewer）。
    expect(sizes.length, 'LobbyScene 未找到 HUD fontSize').toBeGreaterThan(0);
    for (const s of sizes) {
      expect(s, `字号实参仍用 uiScale：${s}`).not.toMatch(/this\.uiScale/);
    }
    expect(lobbyScene, 'setFontSize 实参仍用 uiScale').not.toMatch(/setFontSize\([^;]*this\.uiScale/);
  });

  it('交互提示走屏幕字号自适应；场景名/操作说明仍走 this.fontScale', () => {
    // 提示只报站名，2026-11-28 起按屏幕 13.5 CSS px 自适应（designPxForCssPx），
    // 不再是「18 × this.fontScale」。
    expect(lobbyScene, '交互提示未使用 designPxForCssPx').toMatch(/designPxForCssPx\(promptMetrics/);
    for (const base of [24, 16]) {
      expect(lobbyScene, `基准字号 ${base} 丢失或缩放来源被换掉`).toMatch(
        new RegExp(`Math\\.round\\(\\s*${base}\\s*\\*\\s*this\\.fontScale\\s*\\)`)
      );
    }
  });

  it('hudPlacement 的布局坐标仍用 this.uiScale（不要误改成 fontScale）', () => {
    const placements = lobbyScene.match(/hudPlacement\(\s*this,[^;]*\)/g) ?? [];
    // 不锁具体条数：新增 HUD 元素合法，锁的是「布局坐标出自 uiScale」这一契约。
    expect(placements.length, `hudPlacement 调用数：${placements.length}`).toBeGreaterThanOrEqual(2);
    for (const p of placements) {
      expect(p, `hudPlacement 坐标丢失 uiScale：${p}`).toMatch(/this\.uiScale/);
      expect(p, `hudPlacement 坐标不该用 fontScale：${p}`).not.toMatch(/this\.fontScale/);
    }
  });

  it('两场景都调用共享 helper hudStackedLineY（消除重复实现）', () => {
    const gameScene = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8');
    expect(gameScene, '战斗 HUD 未使用共享 helper').toMatch(/hudStackedLineY\(\s*40 \* this\.uiScale\s*,\s*this\.uiScale\s*,\s*[A-Za-z_$][\w$]*\.height\s*\)/);
    expect(lobbyScene, '大厅 HUD 未使用共享 helper').toMatch(/hudStackedLineY\(\s*40 \* this\.uiScale\s*,\s*this\.uiScale\s*,\s*titleText\.height\s*\)/);
    expect(lobbyScene, 'inline max 实现未消除').not.toMatch(/Math\.max\(\s*38 \* this\.uiScale\s*,\s*[A-Za-z_$][\w$]*\.height \+ 6\s*\)/);
  });
});

describe('画质档位：触屏不等于低画质（不作为所有视觉缺陷的单一解释）', () => {
  it('触屏高规格设备不会直接判 low', () => {
    vi.stubGlobal('navigator', { maxTouchPoints: 5, deviceMemory: 8, hardwareConcurrency: 8 });
    try {
      setVisualQuality('auto');
      expect(getEffectiveVisualQuality()).toBe('medium');
    } finally { vi.unstubAllGlobals(); }
  });

  it('低画质只由真实硬件指标触发', () => {
    vi.stubGlobal('navigator', { maxTouchPoints: 0, deviceMemory: 2, hardwareConcurrency: 8 });
    try {
      setVisualQuality('auto');
      expect(getEffectiveVisualQuality()).toBe('low');
    } finally { vi.unstubAllGlobals(); }
  });

  it('所有档位保留 Bloom（开关由玩家决定，不因低档强制关闭）', () => {
    for (const tier of ['low', 'medium', 'high'] as const) {
      setVisualQuality(tier);
      expect(getVisualProfile().bloomEnabled).toBe(true);
    }
    setVisualQuality('auto');
  });
});

describe('HUD 两行间距 helper：hudStackedLineY（纯函数）', () => {
  const LINE = 1.3; // Phaser 文本行盒 ≈ 字号 × 1.3（保守上界）

  it('桌面 1920 / 1280：fontScale===uiScale 且行盒+6 < 38*uiScale，回退 38*uiScale', () => {
    // 桌面端 fontScale 严格等于 uiScale（见上文"桌面端不叠加可读性补偿"）。
    // 前提必须是 firstLineHeight+6 < 38*uiScale（helper 内部就是这个比较）。
    for (const [uiScale, baseFont] of [[1.0, 24], [0.9, 24]] as const) {
      const topY = 40 * uiScale;
      const firstLineHeight = baseFont * uiScale * LINE;
      expect(firstLineHeight + 6, '前提：行盒+6 必须小于 38*uiScale').toBeLessThan(38 * uiScale);
      expect(hudStackedLineY(topY, uiScale, firstLineHeight)).toBeCloseTo(topY + 38 * uiScale, 6);
    }
  });

  it('触屏 2.4×：行盒超过 38*uiScale，改用行盒 + 6（不重叠）', () => {
    const uiScale = 1.0;
    const topY = 40 * uiScale;
    const firstLineHeight = 24 * 2.4 * LINE;
    const y = hudStackedLineY(topY, uiScale, firstLineHeight);
    expect(firstLineHeight, '前提：2.4× 行盒必须超过 38*uiScale').toBeGreaterThan(38 * uiScale);
    expect(y).toBeCloseTo(topY + firstLineHeight + 6, 6);
    expect(y).toBeGreaterThanOrEqual(topY + firstLineHeight + 6);
  });

  it('触屏 1.6×：行盒超过 38*uiScale，改用行盒 + 6（不重叠）', () => {
    const uiScale = 1.0;
    const topY = 40 * uiScale;
    const firstLineHeight = 24 * 1.6 * LINE;
    const y = hudStackedLineY(topY, uiScale, firstLineHeight);
    expect(firstLineHeight, '前提：1.6× 行盒必须超过 38*uiScale').toBeGreaterThan(38 * uiScale);
    expect(y).toBeCloseTo(topY + firstLineHeight + 6, 6);
    expect(y).toBeGreaterThanOrEqual(topY + firstLineHeight + 6);
  });
});

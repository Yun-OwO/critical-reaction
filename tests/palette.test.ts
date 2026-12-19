import { describe, expect, it } from 'vitest';
import { dyes } from '../src/game/data/dyes';
import {
  BASE_COLORS,
  ELEMENT_COLORS,
  MIX_COLORS,
  SPECTRUM_COLORS,
  STATE_COLORS,
  contrastRatio,
  hexString,
  relativeLuminance,
  spectrumGlyph
} from '../src/game/visual/palette';

describe('视觉基础层：调色板（§15）', () => {
  it('光谱色板与染料定义逐条一致（防止色值漂移导致展示与实战脱节）', () => {
    for (const dye of dyes) {
      const spectrum = SPECTRUM_COLORS[dye.id];
      expect(spectrum, `缺少染料 ${dye.id} 的光谱定义`).toBeDefined();
      expect(spectrum.name).toBe(dye.name);
      expect(spectrum.color).toBe(dye.hex);
      expect(spectrum.wavelength).toBe(dye.wavelength);
    }
    // 反向：光谱表不应有染料表以外的条目
    expect(Object.keys(SPECTRUM_COLORS)).toHaveLength(dyes.length);
  });

  it('每种光谱色都有色盲冗余字形，且字形互不重复（红绿色盲下仍可区分）', () => {
    const glyphs = Object.values(SPECTRUM_COLORS).map((s) => s.glyph);
    expect(glyphs.every((g) => g.length > 0)).toBe(true);
    expect(new Set(glyphs).size).toBe(glyphs.length);
  });

  it('光谱色两两之间不是仅靠色相区分（发光色也各不相同）', () => {
    const glows = Object.values(SPECTRUM_COLORS).map((s) => s.glow);
    expect(new Set(glows).size).toBe(glows.length);
  });

  it('未知染料 id 回退为通用菱形而不是抛错', () => {
    expect(spectrumGlyph('D01')).toBe('●');
    expect(spectrumGlyph('不存在的染料')).toBe('◇');
  });

  it('元素色板覆盖全部设计元素且都有形状语言', () => {
    for (const id of ['H', 'C', 'O', 'Na', 'Cl', 'Fe', 'U', 'cat']) {
      const entry = ELEMENT_COLORS[id];
      expect(entry, `缺少元素 ${id}`).toBeDefined();
      expect(entry.glyph.length).toBeGreaterThan(0);
    }
  });

  it('正文文本在面板底色上达到 WCAG AA 4.5:1', () => {
    expect(contrastRatio(BASE_COLORS.text, BASE_COLORS.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(BASE_COLORS.text, BASE_COLORS.panel)).toBeGreaterThanOrEqual(4.5);
    // 次要文本同样必须达标（原实现约 3:1，属于不合格）
    expect(contrastRatio(BASE_COLORS.textDim, BASE_COLORS.panel)).toBeGreaterThanOrEqual(4.5);
  });

  it('UI 描边/图标等非文本元素达到 3:1', () => {
    expect(contrastRatio(BASE_COLORS.panelEdge, BASE_COLORS.panel)).toBeGreaterThanOrEqual(3);
  });

  it('所有实际渲染的颜色表在面板底色上达到非文本组件 3:1', () => {
    // 消费路径：Menu.ts:334 把 dye.color 写进 --dc，渲染 11px 染料色点与混色外环，
    // 色点就是染料身份组件，因此染料色值本身必须满足 3:1。
    for (const dye of dyes) {
      expect(contrastRatio(dye.hex, BASE_COLORS.panel), `${dye.id} ${dye.name} 色点对比度`).toBeGreaterThanOrEqual(3);
    }
    // 光谱表与 dyes 同源（上方同步测试已锁定），这里独立守住 SPECTRUM_COLORS 自身的色值。
    for (const [id, spectrum] of Object.entries(SPECTRUM_COLORS)) {
      expect(contrastRatio(spectrum.color, BASE_COLORS.panel), `${id} 光谱色对比度`).toBeGreaterThanOrEqual(3);
    }
    // 温度条等由 UIScene 直接渲染 STATE_COLORS。
    for (const [key, color] of Object.entries(STATE_COLORS)) {
      expect(contrastRatio(color, BASE_COLORS.panel), `STATE_COLORS.${key} 对比度`).toBeGreaterThanOrEqual(3);
    }
  });

  it('无渲染消费者的调色板只锁定存在性（显式豁免对比度断言）', () => {
    // ELEMENT_COLORS / MIX_COLORS 目前没有任何渲染消费者（全仓仅 palette.ts 与测试读取），
    // 且条目语义要求保持深色（碳 0x3d3d4a、暗 0x1a0a2e、热 0x7f1d1d 等），
    // 提亮到 3:1 会破坏「碳 / 暗」的语义，故显式豁免对比度断言而不是静默跳过。
    // 若将来出现消费者把它们画到面板上，应改为 3:1 断言，而不是继续放宽。
    for (const [id, entry] of Object.entries(ELEMENT_COLORS)) {
      expect(entry.name, `元素 ${id} 缺少名称`).not.toBe('');
    }
    for (const [key, entry] of Object.entries(MIX_COLORS)) {
      expect(entry.name, `混色 ${key} 缺少名称`).not.toBe('');
    }
  });

  it('相对亮度与对比度计算符合 WCAG 定义', () => {
    expect(relativeLuminance(0x000000)).toBeCloseTo(0, 6);
    expect(relativeLuminance(0xffffff)).toBeCloseTo(1, 6);
    expect(contrastRatio(0xffffff, 0x000000)).toBeCloseTo(21, 3);
    // 对比度与前后景顺序无关
    expect(contrastRatio(0xffffff, 0x000000)).toBeCloseTo(contrastRatio(0x000000, 0xffffff), 6);
  });

  it('对立语义的状态色必须可区分（氧化 vs 还原）', () => {
    expect(STATE_COLORS.oxidized).not.toBe(STATE_COLORS.reduced);
    // 温度阶梯逐级不同，避免玩家读不出当前温度阶段
    const ramp = [
      STATE_COLORS.tempCold,
      STATE_COLORS.tempStable,
      STATE_COLORS.tempOverheat,
      STATE_COLORS.tempCritical,
      STATE_COLORS.tempMeltdown
    ];
    expect(new Set(ramp).size).toBe(ramp.length);
    // 安全与警告必须可区分
    expect(BASE_COLORS.safe).not.toBe(BASE_COLORS.warning);
  });

  it('hexString 输出可用于 CSS 的六位十六进制', () => {
    expect(hexString(0x0a0e1a)).toBe('#0A0E1A');
    expect(hexString(0x000000)).toBe('#000000');
    expect(hexString(0xffffff)).toBe('#FFFFFF');
  });
});
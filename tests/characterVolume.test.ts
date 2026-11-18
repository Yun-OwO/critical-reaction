/**
 * 主体体积感测试（计划 §4.3 / §11.4）。
 *
 * 使用 Chromium Canvas2D 真实光栅化，按 alpha 权重统计可见像素。
 * 旧测试只是统计源码颜色词数，不能证明任何面积 / 体积感，已移除。
 * 明暗面积只用于技术回归，不是美术验收。
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const ROOT = resolve(__dirname, '..');

interface PixelStats { dark: number; mid: number; bright: number; total: number }
const stats = new Map<string, PixelStats>();
const files = ['assets/sprites/actors/hydrogen-core.svg', ...[
  'free-radical', 'oxidizer', 'polymer', 'reducer', 'monomer', 'photom', 'catalyst', 'acid-drop',
  'boss-titration', 'boss-electrolysis', 'boss-chain', 'boss-oxidation'
].map(name => `assets/sprites/enemies/${name}.svg`)];

beforeAll(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    for (const file of files) {
      const svg = readFileSync(resolve(ROOT, file)).toString('base64');
      stats.set(file, await page.evaluate(async data => {
        const image = new Image();
        image.src = `data:image/svg+xml;base64,${data}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 128; canvas.height = 128;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(image, 0, 0, 128, 128);
        const pixels = ctx.getImageData(0, 0, 128, 128).data;
        const out = { dark: 0, mid: 0, bright: 0, total: 0 };
        for (let i = 0; i < pixels.length; i += 4) {
          const alpha = pixels[i + 3] / 255;
          const l = pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114;
          out.total += alpha;
          if (l < 60) out.dark += alpha;
          else if (l < 140) out.mid += alpha;
          else out.bright += alpha;
        }
        return out;
      }, svg));
    }
  } finally { await browser.close(); }
}, 60000);

function analyzeSvg(rel: string): PixelStats { return stats.get(rel)!; }

describe('玩家主体：体积感（普通混合下可读）', () => {
  let a: PixelStats;
  beforeAll(() => { a = analyzeSvg('assets/sprites/actors/hydrogen-core.svg'); });

  it('有实际可见面积，不是空纹理', () => {
    expect(a.total).toBeGreaterThan(1000);
  });

  it('暗面与中间调占多数（体积的来源）', () => {
    const volume = (a.dark + a.mid) / a.total;
    expect(volume, '暗面+中间调占比过低，普通混合下会淡').toBeGreaterThan(0.45);
  });

  it('亮面是少数（发光只占小面积）', () => {
    const brightRatio = a.bright / a.total;
    expect(brightRatio, '亮面过多会回到"荧光符号"的老问题').toBeLessThan(0.4);
  });

  it('存在明确的暗面（<60 亮度）与中间调（60-140）', () => {
    expect(a.dark, '没有暗面 → 没有体积').toBeGreaterThan(0);
    expect(a.mid, '没有中间调 → 平面没有"面"').toBeGreaterThan(0);
  });

  it('明暗面是**硬边**分割，不用渐变（用户指令 2026-10-16）', () => {
    // 旧方向是「渐变做明暗过渡」，实测呈现为写实、有填充的体积感，
    // 与规格 R02（勾线、矢量感）/ R12（明显明暗面）的意图相反。
    // 新方向：受光面与暗面各自平涂 + 硬边切分，暗面用等距排线交代材质。
    const svg = readFileSync(resolve(ROOT, 'assets/sprites/actors/hydrogen-core.svg'), 'utf8');
    expect(svg).not.toContain('linearGradient');
    expect(svg).not.toContain('radialGradient');
    // 硬边亮面：一段以中点为端点的圆弧切出，不含控制点以外的平滑过渡
    expect(svg).toMatch(/A36 36 0 0 0/);
    // 暗面排线：等距直线
    expect(svg).toMatch(/<path d="M\d+ \d+H\d+M\d+ \d+H\d+/);
  });
});

describe('渲染规则：主体普通混合，发光层 ADD', () => {
  const src = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');

  it('玩家主体不是 ADD', () => {
    // 修复前：this.player.setBlendMode(Phaser.BlendModes.ADD)
    expect(src, '玩家主体不得再用 ADD（会被加白成荧光符号）')
      .not.toContain('this.player.setBlendMode(Phaser.BlendModes.ADD)');
  });

  it('敌人主体不是 ADD', () => {
    // 精英：真 Image 创建链上显式 NORMAL（M1 后精英仍走 Image 保 Glow 滤镜）；
    // 普通敌人：成员位，所在 enemyBack/enemyFront 世界带必须 NORMAL（fx/WorldLayer.ts）。
    const m = /const viewImage = this\.add\.image\(pos\.x, pos\.y, key\)[\s\S]*?\.setBlendMode\(([^)]*)\)/.exec(src);
    expect(m, '未找到精英创建链').not.toBeNull();
    expect(m![1]).toBe('Phaser.BlendModes.NORMAL');
    expect(src).toContain("{ key: 'enemyBack', depth: 99.4, blend: Phaser.BlendModes.NORMAL, capacity: 48 }");
    expect(src).toContain("{ key: 'enemyFront', depth: 100.5, blend: Phaser.BlendModes.NORMAL, capacity: 48 }");
  });

  it('Boss 主体不是 ADD（tint 在 ADD 下会被冲到发灰）', () => {
    const m = /const view = this\.add\.image\(pos\.x, pos\.y, bossConfig\.sprite\)[\s\S]*?\.setBlendMode\(([^)]*)\)/.exec(src);
    expect(m, '未找到 Boss 创建链').not.toBeNull();
    expect(m![1]).toBe('Phaser.BlendModes.NORMAL');
  });

  it('光晕层仍然是 ADD（发光是辅助，不是主体）', () => {
    // playerGlow 三件套（M3a 后是 enemyFx 带成员）：带必须 ADD；
    // α 经 playerGlow() 配平（玩家 −50%），数值仍是 0.06 基础值
    expect(src).toContain("{ key: 'enemyFx', depth: 96.8, blend: Phaser.BlendModes.ADD, capacity: 192 }");
    expect(src).toContain("glowDisc(80, playerGlow(0.06), 97.4)");
    expect(src).toContain("glowDisc(32, playerGlow(0.18), 98.6)");
    expect(src).toContain("glowDisc(56, playerGlow(0.12), 98.4)");
  });

  it('Boss aura 层仍然是 ADD', () => {
    const auraAdd = ['      .setTint(bossConfig.color)', '      .setBlendMode(Phaser.BlendModes.ADD);'].join('\n');
    expect(src).toContain(auraAdd);
  });

  it('电子轨道机制未被美术改动破坏', () => {
    expect(src).toContain('orbitElectrons');
    expect(src).toContain('orbitRings');
  });
});

describe('敌人主体：保留化学身份的同时有体积', () => {
  // 8 个普通敌人 + 4 个 Boss 都应有暗面与中间调
  const enemies = [
    'free-radical', 'oxidizer', 'polymer', 'reducer',
    'monomer', 'photom', 'catalyst', 'acid-drop'
  ];
  const bosses = ['boss-titration', 'boss-electrolysis', 'boss-chain', 'boss-oxidation'];

  it('每个敌人 SVG 都有暗面与中间调', () => {
    for (const name of enemies) {
      const a = analyzeSvg(`assets/sprites/enemies/${name}.svg`);
      expect(a.total, `${name} 可见像素不足`).toBeGreaterThan(100);
      expect(a.dark + a.mid, `${name} 缺少暗面/中间调 → 普通混合下会淡`).toBeGreaterThan(0);
    }
  });

  it('每个 Boss SVG 都有暗面与中间调', () => {
    for (const name of bosses) {
      const a = analyzeSvg(`assets/sprites/enemies/${name}.svg`);
      expect(a.total, `${name} 可见像素不足`).toBeGreaterThan(100);
      expect(a.dark + a.mid, `${name} 缺少暗面/中间调`).toBeGreaterThan(0);
    }
  });

  it('没有敌人退化成"同心圆 + 十字线"的基础几何', () => {
    for (const name of enemies) {
      const svg = readFileSync(resolve(ROOT, `assets/sprites/enemies/${name}.svg`), 'utf8');
      // 同心圆 + 十字的典型特征：三个 circle 同一 cx/cy + M..v..h.. 十字路径
      const circles = [...svg.matchAll(/<circle cx="(\d+)" cy="(\d+)" r="(\d+)"/g)];
      const sameCenter = circles.filter((c) => c[1] === circles[0]?.[1] && c[2] === circles[0]?.[2]);
      expect(sameCenter.length, `${name} 仍是同心圆结构`).toBeLessThan(3);
    }
  });
});

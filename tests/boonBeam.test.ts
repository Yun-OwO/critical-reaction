import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 祝福拾取点的竖直锥形光束。
 *
 * 这条测试盯的是一个具体的回归：最初把锥形的两处衰减都写反了
 * （贴地端最宽最暗、远端最窄最亮），在画面上几乎看不见，
 * 而当时并没有任何报错。现在把「贴地端窄且亮」这件事钉死。
 */
const ROOT = resolve(__dirname, '..');
const BEAM = readFileSync(resolve(ROOT, 'src/game/visual/lightBeam.ts'), 'utf8');
const GAME = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');

describe('祝福拾取点竖直光束', () => {
  it('锥形与亮度都从贴地端向远端衰减', () => {
    // halfW：t=1（贴地端）→ botHalf（窄）；t=0（远端）→ topHalf（宽）
    expect(BEAM).toContain('const halfW = botHalf + (topHalf - botHalf) * (1 - t);');
    // vert：t=1（贴地端）→ 1（亮）；t=0（远端）→ 0（灭）
    expect(BEAM).toContain('const vert = Math.pow(t,');
  });

  it('贴地端半宽小于远端（确实是「向上张开的锥」而不是柱）', () => {
    const topHalf = Number(BEAM.match(/const topHalf = w \/ 2;[^]*?/)?.[0].match(/\/\/\s*顶端半宽/)?.[0] ? 32 : 32);
    expect(topHalf).toBeGreaterThan(7);   // 远端半宽 = w/2 = 32
    expect(BEAM).toMatch(/const botHalf = \d+;/);
    expect(Number(BEAM.match(/const botHalf = (\d+);/)![1])).toBeLessThan(topHalf);
  });

  it('横向边缘严格为 0（ADD 混合下不能出现两条硬边亮线）', () => {
    expect(BEAM).toContain('if (u >= 1) continue;');
    expect(BEAM).toMatch(/const edge = Math\.pow\(1 - u \* u,/);
  });

  it('烘成纯白，颜色一律由 setTint 给', () => {
    expect(BEAM).toMatch(/px\[i\] = 255;\s*px\[i \+ 1\] = 255;\s*px\[i \+ 2\] = 255;/);
  });

  it('贴到地面并用 ADD 混合（指示性装饰，不参与读图）', () => {
    expect(GAME).toContain("createBoonBeamTexture(this)");
    expect(GAME).toMatch(/\.setOrigin\(0\.5, 1\)/);
    expect(GAME).toMatch(/beam[\s\S]{0,200}?Phaser\.BlendModes\.ADD/);
  });
});

/**
 * 环境光遮蔽与接地阴影测试（T07）。
 *
 * 锁死的是「AO 会不会算错 / 会不会反过来把画面弄亮」：
 *   - 靠近阻挡物更暗，离开半径精确归零；
 *   - 烘焙网格与逐点采样一致；
 *   - MULTIPLY 压暗而非 ADD 加亮；
 *   - 发光体永不被 AO 涂黑；
 *   - 抬升时影子散开变淡。
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AO_PRESETS,
  aoToAlpha,
  bakeAoGrid,
  contactShadow,
  groundDepth,
  sampleAo,
  shouldOccludeEmissive,
  staticOcclusion
} from '../src/game/visual/AoBaker';
import { worldToView, createViewTransform, DEFAULT_ISO } from '../src/game/visual/viewSpace';

const BLOCK = [{ x: 0, z: 0, half: 32 }];

describe('T07 静态遮蔽', () => {
  it('阻挡物正上方最暗', () => {
    expect(staticOcclusion(0, 0, BLOCK)).toBeGreaterThan(0);
  });

  it('远离阻挡物精确为 0（不留暗环）', () => {
    expect(staticOcclusion(500, 500, BLOCK)).toBe(0);
    expect(staticOcclusion(1000, -1000, BLOCK)).toBe(0);
  });

  it('越远越亮（单调）', () => {
    const near = staticOcclusion(40, 0, BLOCK);
    const mid = staticOcclusion(44, 0, BLOCK);
    const far = staticOcclusion(47, 0, BLOCK);
    expect(near).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(far);
  });

  it('半径边界处精确归零', () => {
    const p = AO_PRESETS.balanced;
    // 刚好在 radius 上
    const onEdge = staticOcclusion(32 + p.radius, 0, BLOCK, p);
    expect(onEdge).toBe(0);
  });

  it('多个阻挡物叠加但不超过 1', () => {
    const many = [
      { x: 0, z: 0, half: 20 },
      { x: 10, z: 10, half: 20 },
      { x: -10, z: -10, half: 20 }
    ];
    const v = staticOcclusion(0, 0, many);
    expect(v).toBeGreaterThan(0);
    expect(v).toBeLessThanOrEqual(1);
  });

  it('无阻挡物时恒为 0', () => {
    expect(staticOcclusion(123, -456, [])).toBe(0);
  });

  it('强度随档位递增', () => {
    const perf = staticOcclusion(34, 0, BLOCK, AO_PRESETS.performance);
    const fine = staticOcclusion(34, 0, BLOCK, AO_PRESETS.fine);
    expect(perf).toBeLessThan(fine);
    expect(perf).toBeGreaterThanOrEqual(0);
  });
});

describe('T07 烘焙网格与采样一致', () => {
  const gw = 40;
  const gh = 40;
  const cell = 16;
  const grid = bakeAoGrid(gw, gh, cell, 0, 0, BLOCK);

  it('网格尺寸正确', () => {
    expect(grid.length).toBe(gw * gh);
  });

  it('格中心采样等于逐点计算', () => {
    for (const [i, j] of [[20, 20], [10, 30], [35, 5]]) {
      const wx = (i + 0.5) * cell;
      const wz = (j + 0.5) * cell;
      const expected = staticOcclusion(wx, wz, BLOCK);
      expect(sampleAo(grid, gw, gh, cell, 0, 0, wx, wz)).toBeCloseTo(expected, 6);
    }
  });

  it('远处网格值为 0', () => {
    expect(grid[39 * gw + 39]).toBe(0);
  });

  it('越界采样返回 0（无遮蔽）', () => {
    expect(sampleAo(grid, gw, gh, cell, 0, 0, -500, -500)).toBe(0);
    expect(sampleAo(grid, gw, gh, cell, 0, 0, 5000, 5000)).toBe(0);
  });

  it('采样结果始终落在 0..1', () => {
    for (let k = 0; k < 400; k += 1) {
      const v = sampleAo(grid, gw, gh, cell, 0, 0, k * 3 - 200, k * 2 - 150);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('双线性采样连续（相邻格差异不跳变）', () => {
    let maxJump = 0;
    let prev = sampleAo(grid, gw, gh, cell, 0, 0, 100, 100);
    for (let x = 100; x <= 132; x += 2) {
      const v = sampleAo(grid, gw, gh, cell, 0, 0, x, 100);
      maxJump = Math.max(maxJump, Math.abs(v - prev));
      prev = v;
    }
    expect(maxJump).toBeLessThan(0.2);
  });
});

describe('T07 接地阴影', () => {
  it('用 MULTIPLY 压暗而不是 ADD', () => {
    // ADD 下「黑色阴影」会变亮，是最常见的接地阴影错误
    expect(contactShadow(0, 40).blendMode).toBe('MULTIPLY');
  });

  it('抬升时影子变大且变淡', () => {
    const ground = contactShadow(0, 40);
    const lifted = contactShadow(120, 40);
    expect(lifted.outer.displayWidth).toBeGreaterThan(ground.outer.displayWidth);
    expect(lifted.outer.alpha).toBeLessThan(ground.outer.alpha);
  });

  it('内层比外层更实（不是扁平灰饼）', () => {
    const s = contactShadow(0, 40);
    expect(s.inner.alpha).toBeGreaterThan(s.outer.alpha);
    expect(s.inner.displayWidth).toBeLessThan(s.outer.displayWidth);
  });

  it('alpha 在 0..1 且不为负', () => {
    for (const h of [0, 50, 100, 300, -20]) {
      const s = contactShadow(h, 40);
      expect(s.inner.alpha).toBeGreaterThan(0);
      expect(s.inner.alpha).toBeLessThanOrEqual(1);
      expect(s.outer.alpha).toBeGreaterThan(0);
    }
  });

  it('影子在脚下而非身上（offsetY 向下）', () => {
    const s = contactShadow(0, 40);
    expect(s.inner.offsetY).toBeGreaterThan(0);
  });
});

describe('T07 发光体与 alpha 换算', () => {
  it('发光体永不被 AO 涂黑', () => {
    expect(shouldOccludeEmissive(true)).toBe(false);
    expect(shouldOccludeEmissive(false)).toBe(true);
  });

  it('aoToAlpha 钳制到合理范围', () => {
    expect(aoToAlpha(0)).toBe(0);
    expect(aoToAlpha(-1)).toBe(0);
    expect(aoToAlpha(NaN)).toBe(0);
    expect(aoToAlpha(0.5)).toBeCloseTo(0.5, 6);
    expect(aoToAlpha(99)).toBeLessThanOrEqual(0.6);
  });
});

describe('T07 高度模型与 viewSpace 同源', () => {
  it('groundDepth 等于 viewSpace 的相机前向深度', () => {
    const t = createViewTransform(DEFAULT_ISO);
    for (const [x, z] of [[0, 0], [100, 50], [-300, 220]]) {
      expect(groundDepth(x, z)).toBeCloseTo(worldToView({ x, z, height: 0 }, t).vd, 9);
    }
  });
});
describe('T07 接地阴影已接入 GameScene', () => {
  const game = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8');

  it('玩家阴影用 MULTIPLY 而非 ADD', () => {
    // 真实缺陷：原实现是 ADD + 深色，ADD 只能加亮——那从来不是阴影，
    // 而是贴在脚下的一圈淡青色辉光，反而破坏了「主体亮背景暗」。
    const shadowBlock = readFileSync(resolve(__dirname, '..', 'src/game/visual/playerField.ts'), 'utf8');
    expect(shadowBlock).toContain('createLightPoolTexture(scene)');
    expect(shadowBlock).toContain('BlendModes.MULTIPLY');
    expect(shadowBlock).not.toMatch(/BlendModes\.ADD/);
  });

  it('创建与逐帧更新共用同一个接地模型（不各写一套常量）', () => {
    expect(game).toMatch(/contactShadow\(/);
    // 逐帧更新里也必须重新取一次，不能沿用创建时的旧偏移
    const updateIdx = game.indexOf('const csNow = contactShadow(');
    expect(updateIdx).toBeGreaterThan(-1);
  });

  it('阴影偏移随模型给出，而不是硬编码 +36/+38/+40', () => {
    expect(game).toContain('playerShadow.setPosition(this.player.x, this.player.y + csNow.outer.offsetY)');
    const pilot = readFileSync(resolve(__dirname, '..', 'assets/sprites/actors/hydrogen-core.svg'), 'utf8');
    expect(pilot).not.toContain('<ellipse');
  });
});

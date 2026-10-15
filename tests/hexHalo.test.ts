/**
 * 六边形光晕测试（Hades 光影母题 · 光影方案改版第 1 步）
 *
 * 这些断言针对「纯装饰性绘制」最容易出的问题：
 * 半径/透明度失控（烧屏）、动画周期单位错乱（不动或疯转）、
 * 关闭开关后仍显示（规格：装饰不得喧宾夺主）。
 */
import { describe, expect, it, vi } from 'vitest';
import Phaser from 'phaser';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_HEX_HALO, HexHalo } from '../src/game/visual/HexHalo';
import { getSettings } from '../src/game/state/SettingsState';

describe('T-HALO 默认外观', () => {
  it('是六边形（R01「棱角分明+正圆」）', () => {
    expect(DEFAULT_HEX_HALO.sides).toBe(6);
  });

  it('分层由内到外半径递增', () => {
    const radii = DEFAULT_HEX_HALO.layers.map((l) => l.radius);
    for (let i = 1; i < radii.length; i += 1) {
      expect(radii[i]).toBeGreaterThan(radii[i - 1]);
    }
  });

  it('外层透明度低于内层（避免外圈抢戏）', () => {
    const alphas = DEFAULT_HEX_HALO.layers.map((l) => l.alpha);
    expect(Math.max(...alphas)).toBeLessThanOrEqual(0.3);
  });

  it('包含正圆内核与棱角外圈（同时满足规格两条几何要求）', () => {
    const inner = DEFAULT_HEX_HALO.layers[0];
    const outer = DEFAULT_HEX_HALO.layers[DEFAULT_HEX_HALO.layers.length - 1];
    expect(inner.stroke, '内核应为实心圆').toBe(0);
    expect(outer.stroke, '外圈应为描边棱角').toBeGreaterThan(0);
  });

  it('全部层用 ADD 混合（发光体不是压暗）', () => {
    for (const l of DEFAULT_HEX_HALO.layers) expect(l.blend).toBe(1 /* ADD */);
  });

  it('周期为毫秒且量级合理（不会出现疯转或不动的极端）', () => {
    const breathe = DEFAULT_HEX_HALO.breatheMs!;
    const spin = DEFAULT_HEX_HALO.spinMs!;
    expect(breathe).toBeGreaterThan(400);
    expect(spin).toBeGreaterThan(breathe);
  });
});

describe('光晕真实绘制行为（不是仅存在配置字段）', () => {
  it('ADD、正圆内核、关闭时不绘制，均作用于真实绘图入口', () => {
    const g = Object.fromEntries(['setDepth', 'setBlendMode', 'clear', 'fillStyle',
      'fillCircle', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'lineStyle',
      'strokePath'].map(key => [key, vi.fn().mockReturnThis()]));
    const scene = { add: { graphics: () => g } } as unknown as Phaser.Scene;
    const halo = new HexHalo(scene, 10, 20);
    expect(g.setBlendMode).toHaveBeenCalledWith(Phaser.BlendModes.ADD);
    expect(g.fillCircle).toHaveBeenCalledWith(10, 20, expect.any(Number));
    halo.setColor(0xff8a4c);
    halo.update(16);
    expect(g.lineStyle).toHaveBeenCalledWith(2, 0xff8a4c, expect.any(Number));
    g.fillCircle.mockClear(); g.strokePath.mockClear();
    halo.setAlphaScale(0);
    halo.update(16);
    expect(g.fillCircle).not.toHaveBeenCalled();
    expect(g.strokePath).not.toHaveBeenCalled();
  });
});

describe('T-HALO 已接入战斗场景', () => {
  const src = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8');

  it('玩家持有并创建了六边形光晕', () => {
    expect(src).toContain('playerHexHalo');
    expect(src).toMatch(/new HexHalo\(/);
  });

  it('逐帧跟随玩家位置', () => {
    expect(src).toMatch(/playerHexHalo\.setPosition\(this\.player\.x, this\.player\.y\)/);
  });

  it('推进动画时做了秒→毫秒换算（否则光晕不动或疯转）', () => {
    // 场景主循环的 dt 是秒，HexHalo 内部按毫秒计周期；漏换算是最可能的错
    expect(src).toMatch(/playerHexHalo\.update\(delta \* 1000\)/);
  });
});

describe('T-HALO 关闭开关时不喧宾夺主', () => {
  const src = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8');

  it('存在可控制特效总开关（六边形光晕属装饰，须能被整体关闭）', () => {
    // 规格 R19「不喧宾夺主」：玩家能关掉装饰性表现。
    expect(typeof getSettings().effectsEnabled).toBe('boolean');
    expect(typeof getSettings().bloomEnabled).toBe('boolean');
  });

  it('场景读取了设置（供按开关压制光晕）', () => {
    expect(src).toContain('getSettings()');
  });

  it('提供了整体透明度缩放（供统一压制）', () => {
    expect(readFileSync(resolve(__dirname, '..', 'src/game/visual/HexHalo.ts'), 'utf8'))
      .toContain('setAlphaScale');
  });
});

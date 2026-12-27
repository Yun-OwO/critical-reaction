/**
 * 地板存在感（用户 2026-12-21：「增加地板透明度，淡化其存在感」）。
 *
 * 地板淡化由 `P.world.deck` 控制；战斗与大厅绘制都必须读取该配置，不能写回字面量。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { P } from '../src/config/params';

const ROOT = resolve(__dirname, '..');
const gameSrc = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');
const lobbySrc = readFileSync(resolve(ROOT, 'src/game/scenes/LobbyScene.ts'), 'utf8');

describe('地板透明度：淡化存在感', () => {
  it('战斗与大厅地板都明显比调整前更透明', () => {
    expect(P.world.deck.battleAlpha).toBeLessThan(0.6);
    expect(P.world.deck.battleAlpha).toBeLessThan(0.72);
    expect(P.world.deck.lobbyAlpha).toBeLessThan(0.6);
    expect(P.world.deck.lobbyAlpha).toBeLessThan(0.76);
  });

  it('透明度都是合法 alpha，呼吸区间围绕基准收拢', () => {
    const { battleAlpha, battleBreathMin, battleBreathMax, lobbyAlpha } = P.world.deck;
    for (const v of [battleAlpha, battleBreathMin, battleBreathMax, lobbyAlpha]) {
      expect(v, 'alpha 必须在 (0, 1]').toBeGreaterThan(0);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(battleBreathMin).toBeLessThan(battleBreathMax);
    // 呼吸是「围绕基准的小幅振荡」，不能把地板推到接近不可见
    expect(battleBreathMin).toBeGreaterThan(0.25);
    expect(battleBreathMax).toBeLessThan(0.65);
    expect(P.world.deck.breathMs).toBeGreaterThan(0);
  });

  it('两个场景都从 P.world.deck 取透明度，地板绘制不再写回字面量', () => {
    // 只针对地板那行 tileSprite：同一文件里祝福光束等另有自己的 alpha，不在这条约束内。
    const deckCall = /tileSprite\([\s\S]*?deckKey\(this\.textures\)\)[\s\S]*?setAlpha\(([\w.]+)\)/;
    expect(gameSrc.match(deckCall)?.[1]).toBe('P.world.deck.battleAlpha');
    expect(gameSrc).toContain('P.world.deck.battleBreathMin');
    expect(gameSrc).toContain('P.world.deck.battleBreathMax');
    expect(gameSrc).toContain('P.world.deck.breathMs');
    expect(lobbySrc.match(deckCall)?.[1]).toBe('P.world.deck.lobbyAlpha');
  });
});

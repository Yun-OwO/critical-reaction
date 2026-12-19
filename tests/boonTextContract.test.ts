import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { BOON_POOL, SPECIAL_BOONS, formatBoonDesc, boonRarityValue } from '../src/game/data/upgrades';
import type { BoonDef } from '../src/game/data/upgrades';
import { P } from '../src/config/params';

/**
 * 祝福（boon）文案 ↔ 实现契约（2026-12-12 全量审查后建立）。
 *
 * 审查发现的问题分两类，各由一组断言守住：
 *
 * 1. **占位符必须被替换干净**：卡片上出现 `{v}` / `{p}` 这种残留，就是把实现细节漏给了玩家。
 * 2. **文案里的数字必须来自配置**：`35%` 压制压力、`{hp}` 电荷折算这类数字以前是
 *    文案里手写的字面量，改配置后文案不变 → 玩家看到的和实际生效的对不上。
 */

const ALL: BoonDef[] = [...BOON_POOL, ...SPECIAL_BOONS];

describe('祝福文案 ↔ 实现', () => {
  it('所有祝福的文案在四种稀有度下都能渲染干净（无占位符残留 / 无 undefined）', () => {
    const rarities = ['common', 'rare', 'epic', 'mythic'] as const;
    for (const boon of ALL) {
      for (const rarity of rarities) {
        for (const weapon of ['melee', 'ranged'] as const) {
          const text = formatBoonDesc({ ...boon, rarity }, weapon);
          expect(text, `${boon.id}(${rarity}/${weapon}) 残留占位符`).not.toMatch(/\{[a-z]+\}/);
          expect(text, `${boon.id}(${rarity}/${weapon}) 出现 undefined`).not.toContain('undefined');
          expect(text.length, `${boon.id} 文案为空`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('电子类祝福的压制压力换算率由 P.boon.electronToPressure 驱动', () => {
    const boon = BOON_POOL.find((b) => b.id === 'h-atk-overload');
    expect(boon).toBeDefined();
    if (!boon) return;
    const pct = Math.round(P.boon.electronToPressure * 100);
    expect(formatBoonDesc(boon)).toContain(`${pct}%`);
    // 手写的 35% 已经改成占位符：配置改了文案必须跟着变
    expect(P.boon.electronToPressure).toBeCloseTo(0.35, 6);
  });

  it('聚合加固不再声称「+最大HP」：纯电子体系下只加价电子上限', () => {
    const boon = BOON_POOL.find((b) => b.id === 'c-sp-fortify');
    expect(boon).toBeDefined();
    if (!boon) return;
    const text = formatBoonDesc(boon);
    expect(text).not.toContain('最大HP');
    expect(text).toContain(`${P.economy.chargePerElectron} 点电荷`);
  });

  it('自修复说「电荷」不说「HP」：实现是 restorePlayerCharge', () => {
    const boon = BOON_POOL.find((b) => b.id === 'c-pass-heal');
    expect(boon).toBeDefined();
    if (!boon) return;
    expect(formatBoonDesc(boon)).toContain('点电荷');
    const src = readFileSync('src/game/scenes/GameScene.ts', 'utf8');
    // 实现在清房时恢复「当前这颗电子的电荷」，不是回一整颗电子、也不是 HP
    expect(src).toMatch(/boonHealValencePerRoom > 0[\s\S]{0,200}restorePlayerCharge\(heal\)/);
  });

  it('晶格冲击：眩晕是瞬时追加夺取，不是「眩晕期间持续夺取」', () => {
    const boon = BOON_POOL.find((b) => b.id === 'c-atk-lattice');
    expect(boon).toBeDefined();
    if (!boon) return;
    const text = formatBoonDesc(boon);
    expect(text).not.toContain('眩晕期间');
    expect(text).toContain('眩晕');
  });

  it('散热涂层的「温度每低10度」写明基准温度（低于 50° 才生效）', () => {
    const boon = BOON_POOL.find((b) => b.id === 'o-pass-temp');
    expect(boon).toBeDefined();
    if (!boon) return;
    expect(formatBoonDesc(boon)).toContain('低于 50°');
    const src = readFileSync('src/game/scenes/GameScene.ts', 'utf8');
    expect(src).toMatch(/gameState\.temperature < 50/);
  });

  it('每个祝福的数值都能取到有限数（rarityScale 没有缺档/NaN）', () => {
    for (const boon of ALL) {
      for (const level of [0, 1, 2]) {
        const v = boonRarityValue(boon, level);
        expect(Number.isFinite(v), `${boon.id} level=${level} 数值不是有限数`).toBe(true);
        expect(v, `${boon.id} level=${level} 数值为负`).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

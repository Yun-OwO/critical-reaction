/**
 * 演出档位接线对账（T09）。
 *
 * 背景：审计发现 `emitVapor` 只有两档预设——G1 与 G0 共用 g0、G3 与 G2 共用 g2。
 * 于是规格里「主角可夸张华丽」与「Boss 阶段级」在观感上**根本不存在差别**，
 * 玩家看到的是同一种雾被放大，而不是不同的演出语言。
 *
 * 这些断言锁死四档各用自己的预设，且强反馈事件真的接上了对应档位。
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EMIT_PRESETS } from '../src/game/fx/VaporField';

const ROOT = resolve(__dirname, '..');
const game = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');

describe('T09 四档各有不同预设', () => {
  const names = ['g0', 'g1', 'g2', 'g3'] as const;

  it('四档预设都存在', () => {
    for (const n of names) expect(EMIT_PRESETS[n]).toBeDefined();
  });

  it('四档参数互不相同（不是同一份放大）', () => {
    const sigs = names.map((n) => JSON.stringify(EMIT_PRESETS[n]));
    expect(new Set(sigs).size).toBe(4);
  });

  it('粒子数随档位递增', () => {
    expect(EMIT_PRESETS.g0.count).toBeLessThan(EMIT_PRESETS.g1.count);
    expect(EMIT_PRESETS.g1.count).toBeLessThan(EMIT_PRESETS.g2.count);
    expect(EMIT_PRESETS.g2.count).toBeLessThan(EMIT_PRESETS.g3.count);
  });

  it('G3 寿命最长（阶段转换要有长时间可见的余韵）', () => {
    expect(EMIT_PRESETS.g3.lifeMax).toBeGreaterThan(EMIT_PRESETS.g2.lifeMax);
    expect(EMIT_PRESETS.g3.lifeMax).toBeGreaterThan(EMIT_PRESETS.g1.lifeMax);
  });

  it('emitVapor 按档位分派，不复用预设', () => {
    expect(game).toMatch(/tier === 'G0' \? EMIT_PRESETS\.g0/);
    expect(game).toMatch(/EMIT_PRESETS\.g1/);
    expect(game).toMatch(/EMIT_PRESETS\.g2/);
    expect(game).toMatch(/EMIT_PRESETS\.g3/);
  });
});

describe('T09 装饰性判定收紧', () => {
  it('G0 与 GM 算装饰，G1 起是玩家会注意的反馈', () => {
    // GM 是常态环境雾（2026-10-17）：不打斗时也一直在铺，
    // 玩家不会去「数」它，所以和 G0 一样属于可被预算削减的装饰。
    // G1–G3 仍然是会主动注意到的反馈，负载收紧时优先保住。
    expect(game).toMatch(/const decorative = tier === 'G0' \|\| tier === 'GM';/);
    expect(game).not.toMatch(/const decorative = tier === 'G0' \|\| tier === 'G1';/);
  });
});

describe('T09 强反馈事件已接线', () => {
  const countTier = (tier: string): number =>
    (game.match(new RegExp(`emitVapor\\('${tier}'`, 'g')) ?? []).length;

  it('G3 至少接在 4 个强反馈点上', () => {
    expect(countTier('G3')).toBeGreaterThanOrEqual(4);
  });

  it('模式切换接 G3', () => {
    expect(game).toMatch(/spawnModeBurst\(color\);[\s\S]{0,200}?emitVapor\('G3'/);
  });

  it('Boss 阶段 2 与阶段 3 各接 G3', () => {
    expect(game).toMatch(/boss\.phase = 2;[\s\S]{0,200}?emitVapor\('G3'/);
    expect(game).toMatch(/boss\.phase = 3;[\s\S]{0,200}?emitVapor\('G3'/);
  });

  it('玩家死亡接 G3', () => {
    expect(game).toMatch(/this\.playerDying = true;[\s\S]{0,200}?emitVapor\('G3'/);
  });

  it('G0 接在核心命中路径上（不是可有可无的点缀）', () => {
    // oxidizeInteraction 是主武器的有效命中结算——最高频的攻击事件。
    // G0 之前零调用点，等于常态战斗完全没有云雾。
    expect(game).toMatch(/private oxidizeInteraction[\s\S]*?emitVapor\('G0'/);
    expect(countTier('G0')).toBeGreaterThanOrEqual(2);
  });

  it('G0 用最低档预设（高频事件不得拔高粒子成本）', () => {
    expect(EMIT_PRESETS.g0.count).toBeLessThan(EMIT_PRESETS.g1.count);
    expect(EMIT_PRESETS.g0.count).toBeLessThan(EMIT_PRESETS.g3.count);
  });
});
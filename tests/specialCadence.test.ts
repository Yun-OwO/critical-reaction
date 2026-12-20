import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { P } from '../src/config/params';

/**
 * 三斩刀光衔接，但第三斩必须承担贴身风险。
 *
 * 2026-12-07 数值迁到 `src/config/params.ts`：本测试的职责从「扫源码里的字面量」
 * 变成「**读配置值 + 扫源码确认它在用配置**」。两者缺一不可：
 *   - 只读配置 → 有人把 GameScene 改回字面量也发现不了；
 *   - 只扫源码 → 数值本身对不对没被验证。
 */
const ROOT = resolve(__dirname, '..');
const SRC = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');
const { intervalMs, sweepMs, iframeSec } = {
  intervalMs: P.combat.spinSlashIntervalMs,
  sweepMs: P.combat.spinSlashSweepMs,
  iframeSec: P.combat.spinSlashIframeSec
};

describe('旋斩节拍', () => {
  it('三斩间隔与扫掠时长来自同一组配置常量', () => {
    expect(SRC, 'SPIN_SLASH_INTERVAL_MS 必须取自配置').toMatch(
      /const SPIN_SLASH_INTERVAL_MS = P\.combat\.spinSlashIntervalMs;/
    );
    expect(SRC, 'SPIN_SLASH_SWEEP_MS 必须取自配置').toMatch(/const SPIN_SLASH_SWEEP_MS = P\.combat\.spinSlashSweepMs;/);
    // runSlash 三次调用必须用常量（0 / N / 2N），不允许再出现字面量 260 / 520
    expect(SRC).toMatch(/runSlash\(0\);\s*runSlash\(SPIN_SLASH_INTERVAL_MS\);\s*runSlash\(SPIN_SLASH_INTERVAL_MS \* 2\);/);
    expect(SRC, '仍存在旧的 260/520 字面量').not.toMatch(/runSlash\(\s*(260|520)\s*\)/);
    expect(SRC, '每斩扫掠时长必须走常量').toMatch(/const perSlashMs = SPIN_SLASH_SWEEP_MS;/);
  });

  it('刀光跨越下一斩起点，收尾不超过基础近战冷却', () => {
    expect(sweepMs).toBeGreaterThan(intervalMs);
    expect(2 * intervalMs + sweepMs).toBeLessThanOrEqual(1000 * P.combat.baseAttackIntervalSec * P.combat.weaponCooldownMultMelee);
    // 唯一的硬约束改成「不跨过两斩以外」：整段仍在三斩窗口内
    expect(sweepMs, '扫掠超过两倍间隔时刀光会拖到第三斩之后').toBeLessThanOrEqual(intervalMs * 2);
  });

  it('无敌窗口保护前两次出刀，不覆盖第三次', () => {
    expect(iframeSec * 1000).toBeGreaterThan(intervalMs);
    expect(iframeSec * 1000).toBeLessThan(intervalMs * 2);
    expect(SRC, '旋斩仍写死 0.42 秒无敌').not.toMatch(/playerSwingIFrameTimer, 0\.42/);
  });
});

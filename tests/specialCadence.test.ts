import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { P } from '../src/config/params';

/**
 * 光剑特殊攻击（旋斩）的节拍契约（用户 2026-11-29：「光剑武器特殊攻击的间隔减小 35%」）。
 *
 * 旋斩原来是三斩 0/260/520ms、每斩扫掠 320ms（整段 ≈840ms）。间隔压到 65% 后
 * 应为 0/169/338ms、每斩 208ms（整段 ≈546ms），且**三段都从同一组常量推导**——
 * 否则下次调手感会出现「第二斩还在 260、第三斩已经 169」这种错位。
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

describe('旋斩节拍（-35%）', () => {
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

  it('间隔仍是原节拍的 65%；扫掠在 2026-12-10 被单独拉长（用户调参）', () => {
    expect(intervalMs).toBe(Math.round(260 * 0.65));
    // 扫掠原来也按 65% 缩放（208ms）；用户 2026-12-10 把 params.combat.spinSlashSweepMs
    // 调到 258ms，比斩间隔还长——这是**有意**的：刀光跨越下一斩起点，三斩连成一片。
    expect(sweepMs).toBe(258);
    // 唯一的硬约束改成「不跨过两斩以外」：整段仍在三斩窗口内
    expect(sweepMs, '扫掠超过两倍间隔时刀光会拖到第三斩之后').toBeLessThanOrEqual(intervalMs * 2);
  });

  it('无敌窗口按配置落位（原 0.42s；2026-12-10 用户调成 0.1s）', () => {
    expect(iframeSec).toBeCloseTo(0.1, 3);
    expect(SRC, '旋斩仍写死 0.42 秒无敌').not.toMatch(/playerSwingIFrameTimer, 0\.42/);
  });
});

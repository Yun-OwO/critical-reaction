/**
 * 平衡派生逻辑（数值本体在 `src/config/params.ts`）。
 *
 * ## 为什么这里只剩两个函数
 *
 * 2026-12-11：原本这里有一整张 `BALANCE` 数值表（player / shield / dash / temperature /
 * overload / samples / economy / combat / reaction / economy2），与 `src/config/params.ts`
 * 构成**两个数值真源**——想比较「蓄力 0.5s 与无敌 0.7s 的比例」要开两个文件，
 * 而且 params 里已经有 combat/economy 组，同一个语义在两边各有一份。
 *
 * 现在所有数字都在 params：`P.player` / `P.shield` / `P.dash` / `P.temperature` /
 * `P.overload` / `P.samples` / `P.progression` / `P.merchant` / `P.reaction` / `P.boon`，
 * 本文件只保留**需要跨场景共用同一公式**的派生函数与自检，避免 GameScene 与 UIScene
 * 各写一遍导致数值漂移。
 */
import { P } from '../../config/params';

/**
 * 清房升温（自适应难度）：本房间清空耗时 elapsedSec 对应的实际升温（°）。
 * 快于 par 秒 → 接近 maxRise；慢于 par×2 → 衰减到 minRise；ratio 钳制在 [0, 3]。
 * 提取为纯函数：GameScene 与 UIScene 共用同一公式，避免两边各写一遍导致数值漂移。
 */
export function pacingHeatRise(elapsedSec: number): number {
  const par = P.temperature.pacingParSec;
  const ratio = Math.max(0, Math.min(3, elapsedSec / Math.max(1, par)));
  const t = Math.max(0, Math.min(1, 1 - (ratio - 0.5) / 1.5));
  return P.temperature.pacingMinRise + (P.temperature.pacingMaxRise - P.temperature.pacingMinRise) * t;
}

/**
 * 平衡自检：供单测断言关键区间，避免手滑改出破坏体验的数值。
 * 返回违规项列表（空数组表示通过）。
 */
export function validateBalance(): string[] {
  const issues: string[] = [];
  if (P.player.maxVelocity < 200 || P.player.maxVelocity > 1200) {
    issues.push('maxVelocity 超出可玩区间 200-1200');
  }
  // 自然散热已移除（v0.2.2）：温度只升不降，靠还原注入/里程碑/水池回落
  if (P.temperature.coolInCombat !== 0 || P.temperature.coolOutOfCombat !== 0) {
    issues.push('自然散热应为 0（设计决策：温度只升不降，降温走还原注入）');
  }
  if (P.dash.cooldownSec <= 0) issues.push('冲刺冷却必须为正');
  if (P.samples.killHeatDivisor <= 0) issues.push('killHeatDivisor 必须为正，避免除零');
  if (P.overload.selfDamagePerSec <= 0) issues.push('过载自损速率必须为正');
  if (P.overload.tempThreshold < 60 || P.overload.tempThreshold > 80) {
    issues.push('过载阈值应落在过热区（60-80）之间，过低会长期过载、过高则机制无法触达');
  }
  if (P.progression.relicUpgradeCosts[1] <= P.progression.relicUpgradeCosts[0]) {
    issues.push('遗物升级花费必须递增');
  }
  if (P.progression.weaponUpgradeCosts[1] <= P.progression.weaponUpgradeCosts[0]) {
    issues.push('武器升级花费必须递增');
  }
  // 定价锚点：Hades 的可预期性来自「玩家能心算」，定价一旦出现零头就废掉这个前提
  const m = P.merchant;
  if (m.priceAnchor <= 0) issues.push('定价锚点必须为正');
  for (const [key, price] of Object.entries(m.prices)) {
    if (price % m.priceAnchor !== 0) {
      issues.push(`诡商定价 ${key}=${price} 不是 ${m.priceAnchor} 的倍数（会破坏可心算性）`);
    }
  }
  if (m.shopSlots < m.guaranteedRarePerLayer) {
    issues.push('货架格数必须 ≥ 保底稀有数，否则「每层必有提纯台」无法兑现');
  }
  if (m.couponToSample <= 0) issues.push('局内样本折算率必须为正');
  if (m.investReserveCap <= 0) issues.push('投资储备上限必须为正');
  return issues;
}

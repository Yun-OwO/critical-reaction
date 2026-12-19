import { P } from '../../config/params';
/**
 * 护盾纯逻辑（设计文档 §4 护盾）：**连续电荷点数**口径。
 *
 * 护盾以「电荷点数」为单位（1 颗价电子 = CHARGE_PER_ELECTRON 点），是连续值：
 * 伤害吸收精确到点，只把余量传给电荷/价电子，不再按整颗电子吞掉不足/溢出。
 * 本模块是唯一权威的护盾算法来源，GameScene / HUD 一律消费这里的纯函数，
 * 禁止在别处复刻「点数 ↔ 电子」换算（CHARGE_PER_ELECTRON 只允许出现在展示层）。
 */

/**
 * 护盾上限（点数）= (基础 + 装备 + 遗物) × (1 + 百分比加成)，四舍五入。
 * 基础上限取 P.shield.baseMax（10 点），负值夹到 0。
 */
export function computeShieldCap(base: number, gear: number, relic: number, pct: number): number {
  return Math.max(0, Math.round((base + gear + relic) * (1 + pct / 100)));
}

/**
 * 获得护盾（点数）：加上 amount（halved 时减半），夹到 [0, cap]。
 * 不做 `max(1, …)` 保底——点数是连续量，小增量必须真实保留，否则上限以下的
 * 收益会被抹平（这正是旧「整颗」语义的缺陷）。
 */
export function applyShieldGain(cur: number, cap: number, amount: number, halved: boolean): number {
  const add = halved ? amount / 2 : amount;
  return Math.max(0, Math.min(cap, cur + add));
}

/**
 * 护盾持续衰减（点数）：每秒减 P.shield.decayPerSec，随 dt 线性积分。
 * 护盾为 0 时保持 0（自然不衰减）。
 */
export function applyShieldDecay(cur: number, dt: number): number {
  return Math.max(0, cur - P.shield.decayPerSec * dt);
}

/**
 * 把当前盾夹到上限（点数）：上限下降后**任何路径**都立即生效，负数夹到 0。
 * 唯一实现——装备/遗物/衰减/结算一律走这里，避免各自 `Math.min` 漂移。
 */
export function clampShieldToCap(cur: number, cap: number): number {
  return Math.max(0, Math.min(cur, Math.max(0, cap)));
}

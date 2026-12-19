/**
 * 派生数值（单电子电荷容量 / 定向投资账目）
 *
 * 抽出来的原因很具体：这些算式原先内联在 `GameScene` 的两个方法里，
 * 于是**无法被单元测试覆盖**——只能退化成「读源码 + 正则匹配」，
 * 而那类断言只能证明「代码里出现过某个词」，发现不了算错。
 *
 * 复盘时就栽在这上面，两个真实缺陷都因此漏网：
 *   1. 装备电荷加成被累加两次（`+= maxEhp` 之后又 `(chargeCapacity + maxEhp) * hpMult`）；
 *   2. 同一笔投资在「投入」与「撤离结算」两处各记一次，累计额凭空翻倍，
 *      同时让「死亡作废」彻底失效——钱在死亡前就已经永久落袋了。
 *
 * 现在算式在这里、且有行为级测试锁死，`GameScene` 只负责调用与表现。
 */

/** 电荷容量倍率下限：倍率被压到 0 会让单电子容量归零，故设一个下限。 */
import { P } from '../../config/params';

export const MIN_CHARGE_MULT = P.combat.minChargeMult;

/**
 * 计算单颗价电子的最终电荷容量。
 *
 * 语义约定：**装备给的是加值，进化给的是倍率**——所以先加后乘。
 *
 *   chargeCapacity' = round((chargeCapacity + gearAdd) * chargeMult)
 *
 * 为什么是「单电子电荷」而不是「价电子颗数」：
 * 价电子必须是整数，而装备/进化的加成是连续小量（+20、×1.15 等），
 * 四舍五入成整数电子会让多数加成**直接消失**，也让 hpMult 这类倍率失去意义。
 * 把平滑成长挂到电荷容量上，价电子颗数只由「上限 +N」这类大额加成改变。
 *
 * 陷阱（已修过一次）：不要写成
 *
 *   gameState.chargeCapacity += gearAdd;                        // ← 加了第一遍
 *   gameState.chargeCapacity = round((c + gearAdd) * mult);     // ← 又加一遍
 *
 * @param chargeCapacity 基础/当前单电子容量（不含本项加成）
 * @param gearAdd 装备提供的加值
 * @param chargeMult 染色进化的生命倍率
 */
export function computeChargeCapacity(chargeCapacity: number, gearAdd: number, chargeMult: number): number {
  // NaN 传播是这里最容易踩的坑：Math.max(0.1, NaN) === NaN，
  // 上一行 Math.max(0, NaN) === NaN，于是 NaN 一路传到容量，
  // 玩家生命上限变成 NaN —— 那会让所有比较失效（NaN 恒不等于任何值），
  // 表现为「血条乱跳 / 不掉血」。所以三个入参都要先排除非有限值。
  const base = Number.isFinite(chargeCapacity) ? chargeCapacity : 0;
  const add = Number.isFinite(gearAdd) ? Math.max(0, gearAdd) : 0;
  const mult = Number.isFinite(chargeMult) ? Math.max(MIN_CHARGE_MULT, chargeMult) : 1;
  const v = Math.round((base + add) * mult);
  return Number.isFinite(v) ? Math.max(1, v) : 1;
}

/** 定向投资的局内状态快照。 */
export interface InvestmentRunState {
  /** 手上还剩的催化券 */
  coupons: number;
  /** 本局已投入（尚未兑现） */
  investedThisRun: number;
}

/** 生命倍率的下限：防止倍率被压到 0 导致生命上限归零。 */
/** 一次投入的规划结果。 */
export interface InvestmentPlan {
  /** 实际投入张数 */
  spend: number;
  /** 投入后的局内状态（纯函数返回新对象，不就地改） */
  next: InvestmentRunState;
}

/**
 * 规划一次定向投入。
 *
 * **不触碰跨局累计额**——这是刻意的。累计额只在撤离成功时兑现，
 * 否则投资就没有风险，「牺牲本局战力换跨局进度」这个抉择会消失。
 *
 * @param run 当前局内状态
 * @param unit 单笔投入单位（`all=true` 时忽略）
 * @param all 是否一次投掉全部持有券
 */
export function planInvestment(run: InvestmentRunState, unit: number, all: boolean): InvestmentPlan {
  const coupons = Math.max(0, run.coupons);
  const spend = Math.max(0, Math.min(coupons, all ? coupons : Math.max(0, unit)));
  return {
    spend,
    next: {
      coupons: coupons - spend,
      investedThisRun: run.investedThisRun + spend
    }
  };
}

/**
 * 撤离成功：把本局投入兑现进跨局累计额。
 *
 * 只加一次。调用方负责在结算后把 `investedThisRun` 清零（随局重置），
 * 否则同一笔会被反复兑现。
 */
export function settleInvestment(totalInvested: number, investedThisRun: number): number {
  if (!(investedThisRun > 0)) return totalInvested;
  return totalInvested + investedThisRun;
}

/**
 * 死亡：投入作废，跨局累计额分毫不动。
 *
 * 这是投资系统存在的前提——钱必须跟着人一起出去。
 */
export function forfeitInvestment(totalInvested: number): number {
  return totalInvested;
}

/**
 * 「若此刻撤离」能解锁到的累计额。
 *
 * 只用于 UI 预判展示，**不可**用它写回账本（那正是双记的来源）。
 */
export function projectedInvestment(totalInvested: number, investedThisRun: number): number {
  return totalInvested + Math.max(0, investedThisRun);
}
/**
 * 本次兑现新解锁的条目数（用于「色谱图鉴解锁 ×N」提示）。
 *
 * 抽成函数是因为调用点需要「先算旧、再加钱、再算新」这三步，
 * 顺序一旦写反（先加后比）就会恒为 0，提示永远不出现。
 *
 * @param totalBefore 兑现前的跨局累计额
 * @param totalAfter  兑现后的跨局累计额
 * @param countUnlocked 由累计额映射到已解锁条目数的函数
 */
export function unlockedDelta(
  totalBefore: number,
  totalAfter: number,
  listUnlocked: (total: number) => readonly unknown[]
): number {
  return Math.max(0, listUnlocked(totalAfter).length - listUnlocked(totalBefore).length);
}

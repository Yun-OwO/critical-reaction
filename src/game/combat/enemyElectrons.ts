import { MIN_ENEMY_ELECTRONS, ORBIT_CAPACITY } from './orbit';
import type { EnemyKind } from '../data/rooms';
import { P } from '../../config/params';

/**
 * 敌人电子数基线（单位：颗）。
 *
 * 纯电子体系里「电子颗数」就是敌人的生命值，所以这张表取代了旧的生命值表。
 * 换算依据（保留原来的威胁分层，不重做玩法）：
 *  - 普通追击者/远程 2 颗：两次氧化命中即可清空，对应旧版「杂兵两刀」；
 *  - 坦克/治疗/召唤/护盾 3 颗：职能怪多扛一次，给玩家制造处理优先级；
 *  - `hp` 仍作为难度缩放输入（层数、波次、精英 ×2、事件倍率都乘在它上面），
 *    越过下面的档位线各 +1 颗——这是旧公式 `ceil(hp / hpPerElectron)` 的
 *    离散化版本，只是把连续 HP 收敛成可数的电子；
 *  - 多层怪每多一层 +1 颗（原 `electronLayers` 语义），最多叠到 8 颗；
 *  - 精英至少 4 颗，高难度档位可到 5 颗；
 *  - 8 是硬上限：轨道填满 8 颗即触发惰化，超过会破坏「还原态填满→惰化」的判定。
 *
 * Boss 不走这里：RuntimeBoss 已经按 `bossConfig.orbitCounts` 逐层建轨道，
 * 总计可达 8 颗以上；`BOSS_ELECTRON_CAP` 只是本表与轨道容量的共同上限。
 */
export const ENEMY_ELECTRONS: Record<EnemyKind, number> = {
  chaser: 2,
  ranged: 2,
  tank: 3,
  acid: 2,
  healer: 3,
  sniper: 2,
  summoner: 3,
  shielder: 3
};

/** 难度档位线：hp 越过一条线，普通怪 +1 颗电子。 */
export const ENEMY_ELECTRON_HP_TIERS = [40, 90] as const;

/** 精英怪电子基线（再叠加难度档位，最高 5 颗）。 */
export const ELITE_ELECTRONS = P.combat.eliteElectrons;

/** Boss 单层电子上限（= 轨道容量，惰化判定必须留出满容量）。 */
export const BOSS_ELECTRON_CAP = ORBIT_CAPACITY;

/**
 * 计算一只敌人的电子颗数。
 *
 * @param kind 敌人类型
 * @param hp 生成时传入的缩放后 HP（只作为难度档位输入，不再是生命值）
 * @param layers 电子层数（= 房间层数 + 1，旧 electronLayers 语义）
 * @param isElite 是否精英
 */
export function enemyElectronCount(kind: EnemyKind, hp: number, layers: number, isElite: boolean): number {
  const tier = ENEMY_ELECTRON_HP_TIERS.filter((line) => hp >= line).length;
  let count = (ENEMY_ELECTRONS[kind] ?? MIN_ENEMY_ELECTRONS) + tier;
  if (isElite) count = Math.max(count, ELITE_ELECTRONS + Math.max(0, tier - 1));
  count += Math.max(0, layers - 1);
  const rounded = Math.round(Number.isFinite(count) ? count : MIN_ENEMY_ELECTRONS);
  return Math.min(BOSS_ELECTRON_CAP, Math.max(MIN_ENEMY_ELECTRONS, rounded));
}

/**
 * 发光配平（用户指令 2026-10-16）：玩家发光 **减弱 50%**，其他实体 **增强 50%**。
 *
 * ## 为什么需要单独一条通道
 *
 * 之前所有辉光 α 都是散落在场景代码里的字面量（0.06 / 0.12 / 0.04 …），
 * 「谁亮谁暗」无法一处调整，也无从断言。抽成这里的乘数后：
 *   - 配平关系写在一处、可读可测；
 *   - 后续按画质档微调时不会漏改某个字面量。
 *
 * ## 为什么玩家要压暗
 *
 * 主角脚下就是地面光池 + 三层 ADD 光晕 + 六边形光晕 + Glow 滤镜，五层叠加后
 * 轮廓被自己的光吃掉，看不清「我在哪、朝哪」。压到一半后主体重新读得出来，
 * 同时**周围敌人的亮度相对提高**，交火时的注意力自然落在对手身上。
 */

import { P } from '../../config/params';

export const PLAYER_GLOW_SCALE = P.glow.playerGlowScale;
export const ENTITY_GLOW_SCALE = P.glow.entityGlowScale;

/** 玩家发光：基础 α × 0.5 */
export function playerGlow(baseAlpha: number): number {
  return baseAlpha * PLAYER_GLOW_SCALE;
}

/** 其他实体（敌人 / 弹体 / 电子 / 几何体）发光：基础 α × 1.5 */
export function entityGlow(baseAlpha: number): number {
  return baseAlpha * ENTITY_GLOW_SCALE;
}

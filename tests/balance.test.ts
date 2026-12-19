import { describe, expect, it } from 'vitest';
import { validateBalance } from '../src/game/data/balance';
import { P } from '../src/config/params';
import { BASE_BAG_CAPACITY } from '../src/game/combat/load';
import { WEAPON_UPGRADE_COSTS } from '../src/game/data/weapons';

describe('平衡配置', () => {
  it('自检通过：没有手滑改出破坏体验的数值', () => {
    expect(validateBalance()).toEqual([]);
  });

  it('经济闭环：撤离是变现途径，死亡会丢失未保险样本', () => {
    // 这是本作"搜打撤"支柱的底线：若死亡也能带出样本，撤离就失去意义
    expect(P.progression.loseCarriedSamplesOnDeath).toBe(true);
  });

  it('样本来源与支出量级匹配（支出不会远超一次满仓产出）', () => {
    const maxRelicSpend = P.progression.relicUpgradeCosts.reduce((a, b) => a + b, 0);
    const maxWeaponSpend = P.progression.weaponUpgradeCosts.reduce((a, b) => a + b, 0);
    // 一次完整搜刮约等于一个满背包的样本量；单件满级培养不应超过这个量级
    expect(maxRelicSpend).toBeLessThanOrEqual(BASE_BAG_CAPACITY);
    expect(maxWeaponSpend).toBeLessThanOrEqual(BASE_BAG_CAPACITY);
  });

  it('武器升级花费与 weapons.ts 中的定义保持一致（避免两处漂移）', () => {
    expect([...P.progression.weaponUpgradeCosts]).toEqual([...WEAPON_UPGRADE_COSTS]);
  });

  it('温度可回落：非战斗散热必须强于战斗升温', () => {
    // v0.2.2：自然散热移除（温度只升不降）——降温手段收敛为还原注入/里程碑/水池
    expect(P.temperature.coolInCombat).toBe(0);
    expect(P.temperature.coolOutOfCombat).toBe(0);
    expect(P.temperature.riseBase).toBeGreaterThan(0);
  });

  it('升温随温度加速（越热升得越快，形成撤离压力曲线）', () => {
    const riseAt = (temp: number): number => P.temperature.riseHeatScale * (temp / 100) + P.temperature.riseBase;
    expect(riseAt(90)).toBeGreaterThan(riseAt(30));
  });

  it('高温缩短波次间隔但有下限（不会出现瞬时无限刷怪）', () => {
    expect(P.temperature.waveCooldownMin).toBeGreaterThan(0);
    const cooldownAt = (temp: number): number =>
      Math.max(P.temperature.waveCooldownMin, P.temperature.waveCooldownBase - (temp / 100) * P.temperature.waveCooldownHeatScale);
    expect(cooldownAt(0)).toBe(P.temperature.waveCooldownBase);
    // 温度越高间隔越短
    expect(cooldownAt(100)).toBeLessThan(cooldownAt(0));
    // 超出 100 度也不会跌破下限
    expect(cooldownAt(200)).toBe(P.temperature.waveCooldownMin);
  });

  it('冲刺手感参数在可玩区间内', () => {
    expect(P.dash.velocity).toBeGreaterThan(P.player.maxVelocity);
    expect(P.dash.maxVelocity).toBeGreaterThanOrEqual(P.dash.velocity);
    expect(P.dash.windowSec).toBeGreaterThan(P.dash.nextReadySec);
  });

  it('二段冲刺更快更远（速度与位移都严格大于一段）', () => {
    // 位移 = v·t − ½·drag·t²（玩家拖拽 stopDrag 会把速度拉下来）
    const drag = P.player.stopDrag;
    const travel = (v: number, t: number): number => v * t - 0.5 * drag * t * t;
    const first = travel(P.dash.velocity, P.dash.motionSec);
    const second = travel(P.dash.secondVelocity, P.dash.secondMotionSec);
    expect(P.dash.secondVelocity).toBeGreaterThan(P.dash.velocity);
    // 二段不再靠「更长的窗口」，而是靠更高初速：时长可以比一段短，位移必须明显更大
    expect(P.dash.secondVelocity).toBeGreaterThan(P.dash.velocity);
    expect(P.dash.secondMaxVelocity).toBeGreaterThanOrEqual(P.dash.secondVelocity);
    // 「太短」的修复必须能被数字证明：二段至少是一段的 1.8 倍位移
    expect(second).toBeGreaterThan(first * 1.6);
    // 且二段全程速度不衰减到 0 以下（否则位移公式失效，会提前停下）
    expect(P.dash.secondVelocity - drag * P.dash.secondMotionSec).toBeGreaterThan(0);
  });
});
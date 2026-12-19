import { describe, expect, it } from 'vitest';
import { gameState } from '../src/game/state/GameState';
import { hudSnapshot } from '../src/ui/hudSnapshot';

describe('HUD 只读快照与真实状态一致', () => {
  it('生命 / 护盾 / 电子 / 模式 / 武器没有第二份计数', () => {
    const source = { ...gameState, charge: 51.2, chargeCapacity: 120, shieldCharge: 2.5,
      valence: 2, maxValence: 3, freeElectrons: 4, maxFreeElectrons: 5, mode: 'reduced' as const,
      currentWeapon: 'reaction-cannon' as const };
    const before = structuredClone(source);
    const view = hudSnapshot(source, true);
    // 生命比例 = (完整电子 + 当前电荷) / 满价电子总电荷 = (120 + 51.2) / 360
    expect(view).toMatchObject({ health: '电荷 51.2/120', healthRatio: (120 + 51.2) / 360,
      shield: '护盾 2.5 点', electrons: '自由 4/5', valence: '价电子 2/3', mode: '还原', weapon: '反应炮' });
    expect(source).toEqual(before);
  });
  it('熔毁倒计时与撤离秒数直接读取，不将秒数误当百分比', () => {
    const view = hudSnapshot({ ...gameState, temperature: 96, extracting: true, extraction: 3.4 }, true, 2.5);
    expect(view.temperatureState).toBe('熔毁 2.5s');
    expect(view.route).toBe('撤离 3.4s');
    expect(view.heat).toBe('meltdown');
  });
  it('样本负载、冲刺与大厅标签可读', () => {
    const view = hudSnapshot({ ...gameState, samples: 6, bagCapacity: 12, dashCd: 1.25 }, false);
    expect(view.samples).toBe('样本 6/12');
    expect(view.load).toBe('负载 50%');
    expect(view.dash).toBe('冲刺 1.3s');
    expect(view.route).toBe('反应站');
  });
  it('低电荷告警与死亡不隐藏读数', () => {
    expect(hudSnapshot({ ...gameState, charge: 20, chargeCapacity: 100 }, true).healthBand).toBe('critical');
    expect(hudSnapshot({ ...gameState, charge: -1, chargeCapacity: 100 }, true)).toMatchObject({ health: '电荷 0/100', healthRatio: 0 });
  });
});

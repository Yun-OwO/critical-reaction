import { describe, expect, it } from 'vitest';
import { gameState } from '../src/game/state/GameState';
import { hudSnapshot } from '../src/ui/hudSnapshot';

describe('HUD 只读快照与真实状态一致', () => {
  it('生命 / 护盾 / 电子 / 模式 / 武器没有第二份计数', () => {
    const source = { ...gameState, ehp: 51.2, ehpMax: 120, shieldHp: 12.3,
      valence: 2, maxValence: 3, freeElectrons: 4, maxFreeElectrons: 5, mode: 'reduced' as const,
      currentWeapon: 'reaction-cannon' as const };
    const before = structuredClone(source);
    const view = hudSnapshot(source, true);
    expect(view).toMatchObject({ health: '52/120', healthRatio: 51.2 / 120,
      shield: '护盾 13', electrons: '自由 4/5', valence: '价电子 2/3', mode: '还原', weapon: '反应炮' });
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
  it('低生命告警与死亡不隐藏读数', () => {
    expect(hudSnapshot({ ...gameState, ehp:20, ehpMax:100 }, true).healthBand).toBe('critical');
    expect(hudSnapshot({ ...gameState, ehp:-1, ehpMax:100 }, true)).toMatchObject({ health:'0/100', healthRatio:0 });
  });
});

import type { GameState } from '../game/state/GameState';
import { describeLoad } from '../game/combat/load';
import { getWeapon } from '../game/data/weapons';
import { getLayerName, ROOM_THEMES } from '../game/data/rooms';

/** Only a presentation snapshot; never a second authoritative game state. */
export interface HudSnapshot {
  health: string; healthRatio: number; shield: string;
  healthBand: 'normal' | 'low' | 'critical';
  electrons: string; valence: string; mode: string; weapon: string;
  temperature: string; temperatureRatio: number; temperatureState: string;
  heat: 'cold' | 'stable' | 'hot' | 'critical' | 'meltdown';
  samples: string; load: string; route: string; dash: string;
}

export function hudSnapshot(s: Readonly<GameState>, inBattle: boolean, meltdownLeft?: number): HudSnapshot {
  const temperature = s.temperature;
  const heat = temperature >= 95 ? 'meltdown' : temperature >= 80 ? 'critical'
    : temperature >= 60 ? 'hot' : temperature >= 20 ? 'stable' : 'cold';
  const state = { cold: '低温', stable: '稳定', hot: '过热', critical: '临界', meltdown: '熔毁' }[heat];
  const load = describeLoad(s.samples, s.bagCapacity);
  return {
    health: `${Math.max(0, Math.ceil(s.ehp))}/${s.ehpMax}`,
    healthRatio: Math.max(0, Math.min(1, s.ehp / Math.max(1, s.ehpMax))),
    healthBand: s.ehp / Math.max(1, s.ehpMax) <= 0.28 ? 'critical' : s.ehp / Math.max(1, s.ehpMax) <= 0.55 ? 'low' : 'normal',
    shield: s.shieldHp > 0 ? `护盾 ${Math.ceil(s.shieldHp)}` : '',
    electrons: `自由 ${s.freeElectrons}/${s.maxFreeElectrons}`,
    valence: `价电子 ${s.valence}/${s.maxValence}`,
    mode: s.mode === 'oxidized' ? '氧化' : '还原', weapon: getWeapon(s.currentWeapon).name,
    temperature: `${Math.round(temperature)}°`, temperatureRatio: Math.max(0, Math.min(1, temperature / 100)),
    temperatureState: heat === 'meltdown' && meltdownLeft !== undefined ? `${state} ${Math.max(0, meltdownLeft).toFixed(1)}s` : state,
    heat, samples: `样本 ${s.samples}/${s.bagCapacity}`, load: `负载 ${load.percent}%`,
    route: !inBattle ? '反应站' : s.extracting ? `撤离 ${Math.max(0, s.extraction).toFixed(1)}s`
      : `${getLayerName(s.layer)} · ${ROOM_THEMES[s.currentRoomType].banner}`,
    dash: s.dashCd > 0 ? `冲刺 ${s.dashCd.toFixed(1)}s` : '冲刺就绪'
  };
}

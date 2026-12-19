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

/** 连续数值按 0.1 粒度显示（与 HudCache 签名量化一致）：整数不带尾零，负值夹到 0。 */
function display1(v: number): string {
  const rounded = Math.max(0, Math.round(v * 10) / 10);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * 温度状态标签合成：基础状态文字 + 熔毁读秒 + 清房升温披露。
 * 熔毁优先且互斥——≥95° 有熔毁倒计时时只显示熔毁秒数，不叠加 +N°（熔毁是最紧急的读数，
 * 叠加会稀释"马上要炸"的紧迫感）。无熔毁时若本次清房有升温则追加 `+N°`（N 为四舍五入取整）。
 */
export function composeTempStateLabel(
  baseLabel: string,
  meltdownText: string | null,
  pacingText: string | null
): string {
  if (meltdownText !== null) return meltdownText;
  if (pacingText !== null) return `${baseLabel} ${pacingText}`;
  return baseLabel;
}

export function hudSnapshot(s: Readonly<GameState>, inBattle: boolean, meltdownLeft?: number): HudSnapshot {
  const temperature = s.temperature;
  const heat = temperature >= 95 ? 'meltdown' : temperature >= 80 ? 'critical'
    : temperature >= 60 ? 'hot' : temperature >= 20 ? 'stable' : 'cold';
  const state = { cold: '低温', stable: '稳定', hot: '过热', critical: '临界', meltdown: '熔毁' }[heat];
  const load = describeLoad(s.samples, s.bagCapacity);
  // 生命比例 = 完整电子 + 当前这颗的电荷，分母是满价电子对应的总电荷
  const energyRatio = Math.max(0, Math.min(1,
    (Math.max(0, s.valence - 1) * s.chargeCapacity + s.charge) /
    Math.max(1, s.maxValence * Math.max(1, s.chargeCapacity))));
  return {
    health: `电荷 ${display1(s.charge)}/${s.chargeCapacity}`,
    healthRatio: energyRatio,
    healthBand: energyRatio <= 0.28 ? 'critical' : energyRatio <= 0.55 ? 'low' : 'normal',
    shield: s.shieldCharge > 0 ? `护盾 ${display1(s.shieldCharge)} 点` : '',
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

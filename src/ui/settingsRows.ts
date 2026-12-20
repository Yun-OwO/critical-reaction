import type { GameSettings } from '../game/state/SettingsState';

/** 「清除数据」二次确认窗口（ms）：第一次点击后，窗口内再点一次才真正执行清除。 */
export const CLEAR_DATA_CONFIRM_MS = 3000;

export interface SettingsRow {
  label: string;
  value: string;
  key: string;
}

function boolLabel(v: boolean): string { return v ? '开启' : '关闭'; }

/**
 * 设置面板「开发者」页的行定义（纯函数，便于守卫门控条件）。
 *
 * 「清除数据」只在调试模式开启时出现——本作以「调试叠层（FPS）」开关作为调试模式：
 * 平时该页只有两个显示类开关，避免玩家误触清档；开启后多出一行「清除数据」，
 * 且需要二次点击确认（`clearDataArmed` 为真时显示「再次点击确认」）。
 */
export function developerSettingsRows(settings: GameSettings, clearDataArmed: boolean): SettingsRow[] {
  const rows: SettingsRow[] = [
    { label: '调试叠层（FPS）', value: boolLabel(settings.devOverlayEnabled), key: 'dev-overlay' },
    { label: '显示碰撞箱', value: boolLabel(settings.devHitboxEnabled), key: 'dev-hitbox' }
  ];
  if (settings.devOverlayEnabled) {
    rows.push({
      label: '清除数据',
      value: clearDataArmed ? '再次点击确认' : '点击清除',
      key: 'clear-data'
    });
  }
  return rows;
}

export interface ClearDataClickResult {
  /** true = 确认窗口内的第二次点击：调用方应真正执行清除。false = 刚进入/刷新确认窗口。 */
  execute: boolean;
  /** 本次点击后的确认窗口结束时刻（ms）；execute 时复位为 0。 */
  armedUntil: number;
}

/** 点击「清除数据」的状态机（纯函数）：第一次进入确认，窗口内第二次执行。 */
export function resolveClearDataClick(armedUntil: number, now: number): ClearDataClickResult {
  if (now < armedUntil) return { execute: true, armedUntil: 0 };
  return { execute: false, armedUntil: now + CLEAR_DATA_CONFIRM_MS };
}

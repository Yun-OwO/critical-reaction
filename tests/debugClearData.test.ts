/**
 * 调试模式「清除数据」的 UI 门控与接线（2026-12-20）。
 *
 * 用户确认：复用现有「调试叠层（FPS）」开关作为调试模式；开启后设置 > 开发者页
 * 出现「清除数据」；点击需二次确认，确认后清空全部本地数据并自动刷新。
 * 本文件锁三件事：① 行只在调试叠层开启时出现；② 二次确认状态机；③ Menu.ts
 * 的真实接线（clear-data → runClearData → clearAllLocalData → 成功后 reload）。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CLEAR_DATA_CONFIRM_MS,
  developerSettingsRows,
  resolveClearDataClick
} from '../src/ui/settingsRows';
import { getSettings } from '../src/game/state/SettingsState';
import { readUiCss } from './helpers/uiSource';

const baseSettings = getSettings();
const MENU = readFileSync(resolve(__dirname, '..', 'src/ui/Menu.ts'), 'utf8');

describe('开发者页「清除数据」行门控', () => {
  it('调试叠层关闭（非调试模式）：开发者页没有清除数据行', () => {
    const rows = developerSettingsRows({ ...baseSettings, devOverlayEnabled: false }, false);
    expect(rows.map((row) => row.key)).toEqual(['dev-overlay', 'dev-hitbox']);
    expect(rows.some((row) => row.label.includes('清除数据'))).toBe(false);
  });

  it('调试叠层开启：出现「清除数据」行，未确认时显示「点击清除」', () => {
    const rows = developerSettingsRows({ ...baseSettings, devOverlayEnabled: true }, false);
    expect(rows.map((row) => row.key)).toEqual(['dev-overlay', 'dev-hitbox', 'clear-data']);
    const row = rows[rows.length - 1];
    expect(row.label).toBe('清除数据');
    expect(row.value).toBe('点击清除');
  });

  it('进入确认窗口后行值变为「再次点击确认」', () => {
    const rows = developerSettingsRows({ ...baseSettings, devOverlayEnabled: true }, true);
    expect(rows[rows.length - 1].value).toBe('再次点击确认');
  });
});

describe('「清除数据」二次确认状态机', () => {
  it('第一次点击进入确认窗口，窗口内第二次才执行，过期后重新计时', () => {
    const now = 1_000_000;
    const first = resolveClearDataClick(0, now);
    expect(first).toEqual({ execute: false, armedUntil: now + CLEAR_DATA_CONFIRM_MS });

    const withinWindow = resolveClearDataClick(first.armedUntil, now + CLEAR_DATA_CONFIRM_MS - 1);
    expect(withinWindow).toEqual({ execute: true, armedUntil: 0 });

    const expired = resolveClearDataClick(first.armedUntil, now + CLEAR_DATA_CONFIRM_MS);
    expect(expired.execute).toBe(false);
    expect(expired.armedUntil).toBe(now + CLEAR_DATA_CONFIRM_MS * 2);
  });
});

describe('Menu.ts 接线守卫', () => {
  it('开发者页经 developerSettingsRows 渲染，clear-data 点击走 runClearData', () => {
    expect(MENU).toContain('developerSettingsRows(settings, clearDataArmedUntil > Date.now())');
    expect(MENU).toContain("if (key === 'clear-data') { runClearData(); return; }");
  });

  it('清除成功后只有在 ok 时才重载页面，失败只提示不重载', () => {
    expect(MENU).toContain('clearAllLocalData().then');
    expect(MENU).toMatch(/if \(outcome\.ok\) \{\s*window\.location\.reload\(\);\s*return;\s*\}/);
    expect(MENU).toContain('清除数据失败');
  });

  it('切换页签/关闭设置面板会取消待确认状态', () => {
    expect(MENU).toMatch(/uiSfx\('alert'\);[^\n]*\n\s*disarmClearData\(\);\s*\n\s*activeTab =/);
    expect(MENU).toContain("if (id === 'settings-panel') disarmClearData();");
  });

  it('危险色样式存在（清除数据行可辨识）', () => {
    const css = readUiCss();
    expect(css).toContain('.setting-row-danger .setting-label');
    expect(css).toContain('.setting-row-danger .setting-value');
  });
});

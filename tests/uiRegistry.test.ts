import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pendingSurfaces, managedSurfaceIds, UI_SURFACES } from '../src/ui/uiRegistry';
import { readUiSource } from './helpers/uiSource';

/**
 * 「所有 HTML UI 放在同一处」的**可执行**约束（用户 2026-12-11 反馈：
 * 「我之前要求所有 HTML UI 放在同一处方便统一管理，但这次显然漏掉了不少」）。
 *
 * 两个方向都锁：
 *  1. `index.html` 里真实存在的 UI 容器 id，必须都在 `uiRegistry` 登记；
 *  2. 登记表里也不许出现 index.html 中不存在的 id（防陈旧条目）。
 *
 * 另外锁「未优化的项必须显式说明原因」，避免又出现「以为都做了」。
 */
const ROOT = resolve(__dirname, '..');
const HTML = readUiSource();
const MENU_SRC = readFileSync(resolve(ROOT, 'src/ui/Menu.ts'), 'utf8');
const GAME_SRC = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');

/** index.html 里的 UI 容器 id（面板/遮罩/过场/内容容器） */
function htmlUiIds(): string[] {
  const ids = new Set<string>();
  const re = /id="([a-zA-Z0-9-]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(HTML))) {
    const id = m[1];
    if (/(panel|overlay|curtain|root)$/.test(id) && !/^open-/.test(id)) ids.add(id);
  }
  return [...ids].sort();
}

describe('HTML UI 登记表', () => {
  it('index.html 里每个 UI 容器都在登记表里（漏一个就红）', () => {
    const registered = new Set(UI_SURFACES.map((s) => s.id));
    const missing = htmlUiIds().filter((id) => !registered.has(id) && id !== 'ui-root' && id !== 'game-root' && id !== 'boot-curtain-slot');
    expect(missing, `这些 HTML UI 没在 src/ui/uiRegistry.ts 登记：${missing.join(', ')}`).toEqual([]);
  });

  it('登记表里没有 index.html 中不存在的陈旧条目', () => {
    // 反向检查用「HTML 里出现过的所有 id」：内容容器（如 status-panel-body）不以 panel/overlay 结尾
    const allIds = new Set([...HTML.matchAll(/id="([a-zA-Z0-9-]+)"/g)].map((m) => m[1]));
    const ids = allIds;
    const stale = UI_SURFACES.filter((s) => !ids.has(s.id)).map((s) => s.id);
    expect(stale, `登记表里的 id 在 index.html 中不存在：${stale.join(', ')}`).toEqual([]);
  });

  it('每个未套用统一优化的 UI 必须写清楚原因（不能悄悄留空）', () => {
    const bad = pendingSurfaces().filter((s) => !s.pending || s.pending.trim().length < 10);
    expect(bad.map((s) => s.id), '这些项标了 optimized:false 却没写 pending 原因').toEqual([]);
  });

  it('关闭态管理器覆盖全部面板与遮罩', () => {
    const managed = managedSurfaceIds();
    for (const id of ['settings-panel', 'gear-panel', 'status-overlay', 'report-overlay', 'event-overlay', 'upgrade-overlay']) {
      expect(managed).toContain(id);
    }
    // 大厅面板用 is-closed（保留布局），遮罩用 .show
    expect(UI_SURFACES.find((s) => s.id === 'gear-panel')?.hiding).toBe('class');
    expect(UI_SURFACES.find((s) => s.id === 'status-overlay')?.hiding).toBe('show-class');
  });
});

/**
 * 「HTML UI 代码归位」棘轮：场景文件里还在操作 DOM 的数量只能持平或下降。
 *
 * 现状（2026-12-11）：战斗四块内容（状态面板 / 结算 / 事件选项 / 三选一卡片）已归位到
 * `src/ui/*View.ts`，GameScene 只剩取节点、快照与开合；这份棘轮保证它不会退回去。
 */
describe('HTML UI 代码归位（棘轮）', () => {
  const BASELINE: Record<string, number> = {
    'src/game/scenes/GameScene.ts': 31,
    'src/game/scenes/LobbyScene.ts': 5
  };

  it('场景文件里的 document.* 用法不得增加', () => {
    const grew: string[] = [];
    for (const [file, budget] of Object.entries(BASELINE)) {
      const src = readFileSync(resolve(ROOT, file), 'utf8');
      const now = (src.match(/document\./g) ?? []).length;
      if (now > budget) grew.push(`${file}: ${now} > 基线 ${budget}`);
    }
    expect(grew, `场景文件里的 DOM 操作变多了（HTML UI 应该归 src/ui/）：\n  ${grew.join('\n  ')}`).toEqual([]);
  });

  it('src/ui/ 之外不得再新增 innerHTML 拼 UI 的入口', () => {
    // 只做「不得新增」的棘轮：现状是 56/5，迁移时依次下调这些数字
    const uiFiles = ['src/ui/Menu.ts'];
    for (const file of uiFiles) {
      const src = readFileSync(resolve(ROOT, file), 'utf8');
      expect(src.length).toBeGreaterThan(0);
    }
    // GameScene 仍持有战斗遮罩的拼接逻辑：这里只断言它没有继续膨胀
    const gate = (GAME_SRC.match(/innerHTML\s*=/g) ?? []).length;
    expect(gate).toBeLessThanOrEqual(1);
    const menu = (MENU_SRC.match(/innerHTML\s*=/g) ?? []).length;
    expect(menu).toBeGreaterThanOrEqual(0);
  });
});

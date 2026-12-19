import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { UI_SURFACES } from '../src/ui/uiRegistry';
import { readUiSource } from './helpers/uiSource';

/**
 * 状态面板归位后的契约（2026-12-11，战斗 HTML UI 清单第一项）。
 *
 * 真实行为（开合、焦点、穿戴/卸下）已在浏览器里验过；这里锁的是**结构约定**：
 *  - 标记必须在 HTML 模板里，而不是 GameScene 的字符串拼接；
 *  - 视图必须按 key 缓存节点、监听只有一层委托，不得每次重建重挂；
 *  - 登记表里这一项必须标记为已优化。
 */
const ROOT = resolve(__dirname, '..');
const VIEW = readFileSync(resolve(ROOT, 'src/ui/statusPanelView.ts'), 'utf8');
const GAME = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');
const HTML = readUiSource();

describe('状态面板归位', () => {
  it('标记在 index.html 的模板里', () => {
    expect(HTML).toMatch(/<template id="tpl-inv-slot">/);
    expect(HTML).toMatch(/<template id="tpl-inv-cell">/);
    expect(HTML).toMatch(/class="inv-slot-name"/);
  });

  it('GameScene 里不再拼状态面板的 HTML', () => {
    const start = GAME.indexOf('private buildStatusSnapshot(');
    expect(start, '找不到 buildStatusSnapshot').toBeGreaterThan(-1);
    const region = GAME.slice(start, start + 4200);
    expect(region, '状态面板又回到字符串拼 HTML').not.toMatch(/innerHTML\s*=/);
    expect(GAME, 'inv-slot 标记不应再写死在代码里').not.toMatch(/class="inv-slot"/);
    expect(GAME, 'inv-cell 标记不应再写死在代码里').not.toMatch(/class="inv-cell"/);
  });

  it('视图按 key 缓存节点；innerHTML 只用于叶子图标与祝福文本', () => {
    const code = VIEW.split('\n').filter((line) => !/^\s*(\*|\/\/)/.test(line));
    const writes = code.filter((line) => /innerHTML\s*=/.test(line));
    expect(writes.length).toBeLessThanOrEqual(3);
    for (const line of writes) expect(line).toMatch(/icon|boon|span\.innerHTML/);
  });

  it('交互只有一层委托监听（不再每次重建重挂）', () => {
    const adds = (VIEW.match(/addEventListener\(/g) ?? []).length;
    expect(adds).toBeLessThanOrEqual(5);
  });

  it('登记表把这一项标记为已优化', () => {
    const entry = UI_SURFACES.find((s) => s.id === 'status-panel-body');
    expect(entry?.optimized).toBe(true);
    expect(entry?.pending).toBeUndefined();
  });

  it('destroy() 摘掉自己挂的委托监听（常驻节点上不叠幽灵监听）', () => {
    // #status-panel-body 是 index.html 的常驻节点：场景重开时新视图会再挂一遍，
    // 匿名闭包摘不掉 → 旧视图成了幽灵监听，点一次槽位回吐 N 次回调。
    // 所以每个 addEventListener 必须配一个 removeEventListener，且挂的是同一批具名处理函数。
    const code = VIEW.split('\n').filter((line) => !/^\s*(\*|\/\/)/.test(line)).join('\n');
    const handlers = ['onInvClick', 'onInvDragStart', 'onInvDragOver', 'onInvDragLeave', 'onInvDrop'];
    expect((code.match(/this\.inv\.addEventListener\(/g) ?? []).length).toBe(5);
    expect((code.match(/this\.inv\.removeEventListener\(/g) ?? []).length).toBe(5);
    for (const h of handlers) {
      expect(code, `缺 addEventListener 的具名处理函数 ${h}`).toMatch(new RegExp(`addEventListener\\([^;]*this\\.${h}\\)`));
      expect(code, `缺 removeEventListener 的具名处理函数 ${h}`).toMatch(new RegExp(`removeEventListener\\([^;]*this\\.${h}\\)`));
    }
    expect(GAME, '场景 SHUTDOWN 必须销毁状态面板视图').toContain('this.statusView?.destroy();');
  });
});

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 战斗 → 大厅的过渡（用户 2026-11-29「点继续后回到大厅的过渡太突兀」）。
 *
 * 三条硬约束，任何一条破了都会回到「突兀」：
 * 1. 幕布存在且 z-index **高于**结算/状态遮罩（76）——否则点「继续」后
 *    遮罩先淡掉，中间会闪回一帧明亮的战场；
 * 2. 切场景的计时必须用 DOM 计时器：结算遮罩开着时 renderGate 把 Phaser
 *    主循环 sleep 掉了，`this.time.delayedCall` 不推进（第一版就卡死在幕布全黑处）；
 * 3. 大厅 create 必须把幕布抬起来，否则永远停在黑屏。
 */
const ROOT = resolve(__dirname, '..');
import { resolveCssVars } from './helpers/cssVars';
import { readUiSource } from './helpers/uiSource';

// 数值归一化后 z-index / 背景色都成了 var(--cr-*)，断言前先展开成实际值。
const HTML = resolveCssVars(readUiSource());
const GAME = readFileSync(resolve(ROOT, 'src/game/scenes/GameScene.ts'), 'utf8');
const LOBBY = readFileSync(resolve(ROOT, 'src/game/scenes/LobbyScene.ts'), 'utf8');
const CURTAIN = readFileSync(resolve(ROOT, 'src/ui/sceneCurtain.ts'), 'utf8');

function zIndex(id: string): number {
  const block = new RegExp(`#${id}\\s*\\{[\\s\\S]*?\\}`).exec(HTML)?.[0] ?? '';
  const m = /z-index:\s*(\d+)/.exec(block);
  return m ? Number(m[1]) : NaN;
}

describe('场景过渡幕布', () => {
  it('幕布节点与样式存在，且层级高于结算/状态遮罩', () => {
    expect(HTML).toContain('id="scene-curtain"');
    expect(zIndex('scene-curtain')).toBeGreaterThan(zIndex('status-overlay'));
    expect(HTML).toMatch(/#scene-curtain\.on\s*\{\s*opacity:\s*1;\s*\}/);
  });

  it('幕布颜色与 SCENE_TRANSITION 同源（避免两端色差）', () => {
    const block = /#scene-curtain\s*\{[\s\S]*?\}/.exec(HTML)?.[0] ?? '';
    expect(block).toMatch(/background:\s*#071522/i);
    const motion = readFileSync(resolve(ROOT, 'src/ui/motion.ts'), 'utf8');
    // SCENE_TRANSITION.color 的 r/g/b 拼起来必须就是 #071522
    const r = Number(/color:\s*\{\s*r:\s*(\d+),\s*g:\s*(\d+),\s*b:\s*(\d+)/.exec(motion)?.[1]);
    const g = Number(/color:\s*\{\s*r:\s*(\d+),\s*g:\s*(\d+),\s*b:\s*(\d+)/.exec(motion)?.[2]);
    const b = Number(/color:\s*\{\s*r:\s*(\d+),\s*g:\s*(\d+),\s*b:\s*(\d+)/.exec(motion)?.[3]);
    const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
    expect(hex).toBe('#071522');
  });

  it('transitionToLobby 用 DOM 计时器 + 先唤醒渲染门', () => {
    const fn = /private transitionToLobby\(\): void \{[\s\S]*?\n  \}/.exec(GAME)?.[0] ?? '';
    expect(fn, '缺少 transitionToLobby').not.toBe('');
    expect(fn).toContain('curtainDown(');
    expect(fn, '结算遮罩开着时 Phaser 计时器不会推进').toContain('window.setTimeout(');
    expect(fn).not.toContain('this.time.delayedCall(');
    expect(fn).toContain('releaseRenderGate()');
    expect(fn).toContain("this.scene.start('LobbyScene')");
  });

  it('大厅 create 把幕布抬起来（否则停在黑屏）', () => {
    expect(LOBBY).toContain('curtainUp(');
  });

  it('幕布模块导出成对的落/抬 API，并带异常兜底', () => {
    expect(CURTAIN).toContain('export function curtainDown');
    expect(CURTAIN).toContain('export function curtainUp');
    expect(CURTAIN).toContain('export function curtainReset');
  });
});

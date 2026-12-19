/**
 * 帧率档位改用 Phaser 原生限帧（用户 2026-11-28）。
 *
 * 契约：
 *   - 大厅不再限帧（移除 FramePacer 分频与大厅 ≤60 夹取）；
 *   - 战斗帧上限 = 设置里的 frameCap，通过 `game.loop.setFPSLimit(cap)` 应用，
 *     0 表示无上限；
 *   - 源码中不再出现 FramePacer / `__framePacer`，避免旧分频层残留。
 *
 * 用源码扫描：这两个场景依赖 Phaser Game 实例，在 vitest 里无法稳定复现；
 * 而「某次重构又写回分频」正是源码级回归，扫描最稳。
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const SRC = resolve(ROOT, 'src');

const gameScene = readFileSync(resolve(SRC, 'game/scenes/GameScene.ts'), 'utf8');
const lobbyScene = readFileSync(resolve(SRC, 'game/scenes/LobbyScene.ts'), 'utf8');
const menu = readFileSync(resolve(SRC, 'ui/Menu.ts'), 'utf8');
const main = readFileSync(resolve(SRC, 'main.ts'), 'utf8');

function allSourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) allSourceFiles(path, out);
    else if (name.endsWith('.ts') || name.endsWith('.tsx')) out.push(path);
  }
  return out;
}

describe('帧率档位：Phaser 原生限帧', () => {
  it('不再设置 fps.target，不假设玩家面板刷新率', () => {
    expect(main, 'main.ts 仍写死 target 120').not.toMatch(/target\s*:\s*120/);
    const fpsBlock = main.match(/fps:\s*\{([\s\S]*?)\n\s*\},/);
    expect(fpsBlock, 'main.ts 未找到 fps 配置块').toBeTruthy();
    expect(fpsBlock![1], 'fps 配置仍设置 target').not.toMatch(/target\s*:/);
  });

  it('战斗用 game.loop.setFPSLimit(设置值) 应用上限', () => {
    expect(gameScene, '战斗未使用 Phaser 原生限帧').toMatch(
      /this\.game\.loop\.setFPSLimit\(\s*getSettings\(\)\.frameCap\s*\)/
    );
  });

  it('大厅与战斗共用设置档位（不再有 ≤60 夹取与清零）', () => {
    expect(lobbyScene, '大厅未应用设置档位').toMatch(
      /this\.game\.loop\.setFPSLimit\(\s*getSettings\(\)\.frameCap\s*\)/
    );
    expect(lobbyScene, '大厅仍残留 ≤60 夹取').not.toMatch(/Math\.min\(\s*60\s*,/);
    expect(lobbyScene, '大厅仍调用自定义分频').not.toMatch(/setCapFps|__framePacer/);
  });

  it('设置档位改动立即应用到当前画布，且无旧分频引用', () => {
    expect(menu, '设置仍操作旧分频').not.toMatch(/__framePacer|FramePacer/);
    expect(menu, '设置改动未立即应用原生限帧').toMatch(/uiGame\?\.loop\.setFPSLimit\(next\)/);
  });

  it('FramePacer 分频层已移除，源码不再引用', () => {
    expect(existsSync(resolve(SRC, 'game/visual/FramePacer.ts')), 'FramePacer.ts 仍存在').toBe(false);
    const offenders = allSourceFiles(SRC).filter((f) => {
      const text = readFileSync(f, 'utf8');
      return text.includes('FramePacer') || text.includes('__framePacer');
    });
    expect(offenders, `仍引用 FramePacer：${offenders.join(', ')}`).toEqual([]);
    expect(main, 'main.ts 仍挂分频').not.toMatch(/FramePacer|__framePacer/);
  });
});

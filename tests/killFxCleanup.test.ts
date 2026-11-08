import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EphemeralSweep } from '../src/game/fx/EphemeralSweep';

/**
 * 用户 m18021 第 1 条：「击败敌人后残存特效粒子仍未销毁」的回归护栏。
 *
 * 排查结论（源码事实）：一次性特效的常规回收（updateReactionPairs / updateSmokeClouds /
 * updateBombs / updateMistPools / updateShieldWalls）都排在 update() 的
 * `playerDying` 与 `upgradeSelectionActive || eventOverlayActive` 两处早退之后，
 * 早退期间创建的对象没有任何销毁路径 —— 必须由 EphemeralSweep 的墙钟兜底接管。
 */
const SRC = readFileSync(resolve(__dirname, '..', 'src/game/scenes/GameScene.ts'), 'utf8');

describe('击杀路径的一次性对象都有可靠销毁路径（用户 m18021 第 1 条）', () => {
  it('updateReactionPairs 确实排在 playerDying 早退之后——这正是需要墙钟兜底的原因', () => {
    const earlyReturn = SRC.indexOf('if (this.playerDying) {');
    const pairsCall = SRC.indexOf('this.updateReactionPairs(dt);');
    expect(earlyReturn).toBeGreaterThan(-1);
    expect(pairsCall).toBeGreaterThan(earlyReturn);
  });

  it('电子对（命中/击杀产生的两个圆）登记了 ephemeralFx 墙钟兜底', () => {
    const from = SRC.indexOf('private spawnReactionPair');
    const body = SRC.slice(from, SRC.indexOf('private updateReactionPairs', from));
    expect((body.match(/this\.add\.circle/g) ?? []).length).toBe(2);
    expect((body.match(/this\.ephemeralFx\(/g) ?? []).length).toBe(2);
  });

  it('击杀后只 setVisible(false) 的真 GameObject（精英 view）补了墙钟兜底', () => {
    expect(SRC).toContain('if (target.isElite) this.ephemeralFx(');
  });

  it('Boss 击败路径（view/aura/glow 只隐藏）补了墙钟兜底', () => {
    expect(SRC).toContain('this.ephemeralFx(boss.view');
    expect(SRC).toContain('this.ephemeralFx(boss.aura');
    expect(SRC).toContain('this.ephemeralFx(boss.glow');
  });

  it('其余只在早退之后回收的一次性对象（毒雾/烟雾/炸弹/护盾墙）都登记了兜底', () => {
    for (const fn of ['private spawnMist', 'private spawnSmoke', 'private throwBomb', 'private spawnShieldWall']) {
      const from = SRC.indexOf(fn);
      expect(from).toBeGreaterThan(-1);
      const body = SRC.slice(from, from + 700);
      expect(body).toContain('this.ephemeralFx(');
    }
  });

  it('兜底本身按墙钟生效：到点销毁、已销毁不二次销毁', () => {
    const sweep = new EphemeralSweep();
    const obj = {
      active: true,
      destroyed: 0,
      destroy() {
        obj.active = false;
        obj.destroyed += 1;
      }
    };
    sweep.add(obj, 600, 0);
    sweep.sweep(599);
    expect(obj.destroyed).toBe(0);
    sweep.sweep(600);
    expect(obj.destroyed).toBe(1);
    expect(sweep.size).toBe(0);
  });
});

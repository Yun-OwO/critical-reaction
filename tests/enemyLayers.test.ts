import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const SRC = readFileSync(new URL('../src/game/scenes/GameScene.ts', import.meta.url), 'utf8');

/** 取一个方法体（从 `private name(` 到下一个 `\n  }` 收尾）。 */
function methodBody(name: string): string {
  const start = SRC.indexOf(`private ${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = SRC.indexOf('\n  }', start);
  expect(end).toBeGreaterThan(start);
  return SRC.slice(start, end);
}

describe('多层电子（用户 m18101）', () => {
  it('breakLayerOrKill 先破层、层尽才死', () => {
    const body = methodBody('breakLayerOrKill');
    // 必须存在「还有多层 ⇒ 只减一层并回满」的分支
    expect(body).toMatch(/layersLeft\s*>\s*1/);
    expect(body).toMatch(/layersLeft\s*-=\s*1/);
    expect(body).toMatch(/orbit\.count\s*=\s*Math\.min\([^)]*layerSize/);
    // 破层要销毁一颗 pip，让头顶读数跟得上
    expect(body).toMatch(/layerPips\.pop\(\)/);
    // 只有层尽才走 killEnemy
    const killIdx = body.indexOf('killEnemy');
    const layerIdx = body.indexOf('layersLeft -= 1');
    expect(killIdx).toBeGreaterThan(layerIdx);
  });

  it('spawnEnemy 按层均分电子段并初始化 layersLeft', () => {
    // m18386：总电子数先除以层数得到 perLayer，再让「这一层」的轨道只装 perLayer 颗
    //（旧写法是先建满总量、破层才回到 layerSize，导致第一层特别厚、后续层很薄）。
    expect(SRC).toMatch(/const perLayer = Math\.max\(1, Math\.ceil\(enemyElectronCount\([^)]*\) \/ layers\)\)/);
    expect(SRC).toMatch(/const orbit = createOrbit\(perLayer, ORBIT_CAPACITY\)/);
    expect(SRC).toMatch(/const layerSize = perLayer;/);
    expect(SRC).toMatch(/layersLeft: layers/);
    expect(SRC).toMatch(/layerSize,/);
  });

  it('第一层就有多层：装甲与精英各自加层', () => {
    // 回归锁：楼层 0 原本 layers = 1（第一层全是单层怪），玩家看不到多层机制。
    expect(SRC).toMatch(/const armored = kind === 'tank' \|\| kind === 'shielder';/);
    expect(SRC).toMatch(/layer \+ 1 \+ \(armored \? 1 : 0\) \+ \(isElite \? 1 : 0\)/);
  });

  it('RuntimeEnemy 暴露 layersLeft / layerSize 字段', () => {
    expect(SRC).toMatch(/layersLeft: number;/);
    expect(SRC).toMatch(/layerSize: number;/);
  });
});

describe('卫星与轨道环同步（用户 m18101）', () => {
  it('卫星角度用累加 travel，而不是墙钟 time.now', () => {
    expect(SRC).toMatch(/ring\.travel \+= ring\.speed \* dt/);
    expect(SRC).toMatch(/const angle = ring\.travel \+ ring\.phase/);
    // 回归锁：卫星角度不得再用 time.now（定格期间 dt 停走、墙钟继续走 ⇒ 错位）
    expect(SRC).not.toMatch(/const angle = this\.time\.now[^;]*ring\.speed/);
  });

  it('三条环都带 travel 初值', () => {
    expect(SRC.match(/travel: 0 \}/g)?.length).toBe(3);
  });
});

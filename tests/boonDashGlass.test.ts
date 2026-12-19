import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 引爆冲刺 / 玻璃大炮 —— 文案↔实现对齐回归（2026-12-19）。
 *
 * 背景：全文档事实核查发现原《祝福文案与实现审查》把这两条误判为「一致」：
 *  - 引爆冲刺 h-dash-detonate 文案「冲刺结束爆炸」，旧实现却在 doDash 开始时立即结算。
 *  - 玻璃大炮 h-pass-glass 文案「氧化夺取 +{n} 颗」，旧实现按 v×0.35 累加后被 floor 成 0，单卡不生效。
 * 已按「改实现对齐文案」修复，本测试把两处结构锁死，防止回退。
 *
 * 说明：与 electronPressure/claimsMatchImplementation 一致，采用源码结构断言（不驱动整个 Phaser 场景）。
 */

const src = readFileSync(resolve(__dirname, '../src/game/scenes/GameScene.ts'), 'utf8');

/** 剥掉行注释与块注释，避免「不再写 X」的注释误伤否定断言。 */
function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('引爆冲刺 h-dash-detonate：冲刺结束才爆炸', () => {
  it('引爆逻辑收敛在独立的 dashDetonate() 方法里', () => {
    const start = src.indexOf('private dashDetonate(): void {');
    expect(start, 'dashDetonate 方法应存在').toBeGreaterThanOrEqual(0);
    const body = src.slice(start, src.indexOf('private doDash(): void {'));
    expect(body).toContain('P.boon.detonateRadius');
    expect(body).toContain('this.boonDetonateCount - 1');
  });

  it('doDash 起步不再结算引爆（消费点已移出）', () => {
    const start = src.indexOf('private doDash(): void {');
    const nextMethod = src.indexOf('\n  private ', start + 1);
    const body = src.slice(start, nextMethod);
    expect(body).not.toContain('boonDetonateCount');
  });

  it('引爆在冲刺结束分支（dashControlActive 置 false）触发', () => {
    // dashMotionTimer 归零 → dashControlActive=false 的收尾分支调用 dashDetonate()。
    expect(src).toMatch(/dashControlActive = false;[\s\S]{0,200}?this\.dashDetonate\(\);/);
  });

  it('全文只有一处 boonDetonateCount 的消费（stealElectrons 补齐）', () => {
    expect(src.split('this.boonDetonateCount - 1').length - 1).toBe(1);
  });
});

describe('玻璃大炮 h-pass-glass：氧化夺取给足 v 颗', () => {
  const stripped = stripComments(src);
  const glassCase = stripped.match(/case 'h-pass-glass':([\s\S]*?)break;/)![1];

  it('按 sign * v 累加整颗电子，不再乘 0.35 被 floor 吞掉', () => {
    expect(glassCase).toContain('this.boonExtraElectronOxidize += sign * v;');
    expect(glassCase).not.toContain('ELECTRON_TO_PRESSURE');
  });

  it('受伤额外失去价电子的代价（glassCannonPenalty）保留', () => {
    expect(glassCase).toContain('this.boonGlassCannonPenalty += sign;');
  });

  it('消费点仍是 extraHits = floor((boonExtraElectronOxidize + …) * electronMult)', () => {
    // 与 electronPressure.test.ts 锁的是同一行：累加改为整颗后，单张 epic(v=1) 即 floor(1)=1。
    expect(stripped).toContain(
      'const extraHits = Math.floor((this.boonExtraElectronOxidize + this.relicOxidizeBonus / 10 + critExtra) * this.electronMult);'
    );
  });
});

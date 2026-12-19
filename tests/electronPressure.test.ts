import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { rollPressureFraction } from '../src/game/combat/electronPressure';

/**
 * 过载打击的压制结算（#49）。
 *
 * 语义：rarityScale 1/2/3/4 × 0.35 = 0.35/0.70/1.05/1.40 压制压力。
 * 整数部分由 applyElectronPressure 的 while 循环逐颗保底结算，
 * 只有扣除整数后的小数部分交给 rollPressureFraction 按种子 RNG 掷概率。
 * 因此 1.40 必须读作「保底 1 颗 + 40% 再 1 颗」，绝不能靠 helper 直接掷 1.40（恒真）。
 */
describe('rollPressureFraction 概率边界', () => {
  it('0.35 在小数点以下成功、达到或超过 0.35 失败（严格小于）', () => {
    expect(rollPressureFraction(0.35, () => 0)).toBe(true);
    expect(rollPressureFraction(0.35, () => 0.349999)).toBe(true);
    expect(rollPressureFraction(0.35, () => 0.35)).toBe(false);
    expect(rollPressureFraction(0.35, () => 0.9)).toBe(false);
  });

  it('0.4（1.40 扣掉保底整数后的余数）成功率恰为 40%', () => {
    const fraction = 1.4 - 1;
    expect(fraction).toBeCloseTo(0.4, 10);
    expect(rollPressureFraction(fraction, () => 0.399999)).toBe(true);
    expect(rollPressureFraction(fraction, () => 0.4)).toBe(false);
    expect(rollPressureFraction(fraction, () => 1 - Number.EPSILON)).toBe(false);
  });

  it('整数或负余数不再掷骰，避免概率结算二次保底', () => {
    const rng = vi.fn(() => 0);
    expect(rollPressureFraction(0, rng)).toBe(false);
    expect(rollPressureFraction(-0.2, rng)).toBe(false);
    expect(rng).not.toHaveBeenCalled();
  });
});

describe('过载压制接线回归（GameScene）', () => {
  const src = readFileSync(resolve(__dirname, '../src/game/scenes/GameScene.ts'), 'utf8');

  it('整数保底仍由 applyElectronPressure 的 while 循环负责，余数才交给 rollPressureFraction', () => {
    const body = src.slice(
      src.indexOf('private applyElectronPressure('),
      src.indexOf('/**', src.indexOf('private applyElectronPressure('))
    );
    expect(body).toMatch(/while \(pressure >= 1\) \{\s*pressure -= 1;/);
    expect(body).toMatch(/rollPressureFraction\(pressure, this\.rng\.floatFn\)/);
  });

  it('overload 压力通过 applyElectronPressure 的第 5 参数传入，而非在 extraHits 中 floor', () => {
    // 逐个定位调用点，取到下一个 applyElectronPressure 之前的整段 —— 不用一个贪婪正则只命中第一处
    const callStarts: number[] = [];
    const marker = 'this.applyElectronPressure(';
    for (let i = src.indexOf(marker); i !== -1; i = src.indexOf(marker, i + marker.length)) callStarts.push(i);
    const segments = callStarts.map((start, idx) => src.slice(start, callStarts[idx + 1] ?? src.length));
    const oxidizedSegments = segments.filter((seg) => seg.startsWith("this.applyElectronPressure(orbit, 'oxidized',"));
    expect(oxidizedSegments.length, 'oxidized 调用点应为 2 处（普通敌人 + Boss）').toBe(2);
    for (const seg of oxidizedSegments) {
      expect(seg).toContain('}, undefined, this.boonOverloadPressure);');
    }
    // Boss 路径（hitBoss 内）必须带上第 5 参
    const hitBossSeg = oxidizedSegments.find((seg) => seg.includes('boss.view.x, boss.view.y - 190, -1, 0x67E8F9'));
    expect(hitBossSeg, 'hitBoss 的 oxidized 调用段应存在').toBeDefined();
    expect(hitBossSeg!).toContain('}, undefined, this.boonOverloadPressure);');

    const extraHits = src.match(/const extraHits = [^;]+;/);
    expect(extraHits, 'extraHits 行应存在').not.toBeNull();
    expect(extraHits![0]).not.toContain('boonOverloadPressure');
    expect(extraHits![0]).toBe(
      'const extraHits = Math.floor((this.boonExtraElectronOxidize + this.relicOxidizeBonus / 10 + critExtra) * this.electronMult);'
    );
  });

  it('小数压制不按 orbit.count 短路，保住同 seed 的 RNG 序列', () => {
    const body = src.slice(
      src.indexOf('private applyElectronPressure('),
      src.indexOf('/**', src.indexOf('private applyElectronPressure('))
    );
    expect(body).toContain('if (rollPressureFraction(pressure, this.rng.floatFn)) {');
    expect(body).not.toMatch(/mode !== 'oxidized' \|\| orbit\.count > 0\) && rollPressureFraction/);
  });

  it('boonOverloadPressure 仅由 h-atk-overload 按 ±v×0.35 增删，并在重置时清零', () => {
    expect(src).toMatch(/private static readonly ELECTRON_TO_PRESSURE = P\.boon\.electronToPressure;/);
    expect(src).toMatch(
      /case 'h-atk-overload':\s*this\.boonOverloadPressure \+= sign \* v \* GameScene\.ELECTRON_TO_PRESSURE;/
    );
    expect(src).toMatch(/this\.boonOverloadPressure = 0;/);
    // 过载分支不得再改别的电子计数字段（旧实现写的是 boonExtraElectronOxidize）
    const overloadCase = src.match(/case 'h-atk-overload':([\s\S]*?)case '/)![1];
    expect(overloadCase).not.toContain('boonExtraElectronOxidize');
    expect(overloadCase).toContain('boonOverloadPressure');
  });

  it('#31 的 rollSpecialChoices wrapper 注入本局已绑定 RunRng', () => {
    expect(src).toMatch(
      /private rollSpecialChoices\(count: number\): BoonDef\[\] \{\s*return rollSpecialChoices\(count, gameState\.ownedSpecialBoons, this\.rng\.floatFn\);\s*\}/
    );
  });
});

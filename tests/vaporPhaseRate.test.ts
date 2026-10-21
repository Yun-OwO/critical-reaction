/**
 * 相位推进速率的**行为级**守护测试。
 *
 * 与 `tests/vaporKernel.test.ts` 里那条「纹路速度 = 雾体速度」的区别：
 * 那条是在测试里自己重算一遍公式（`speed * dt * WISP_ADVECT`），**从不执行
 * `VaporField.update()`**，所以工作树里曾出现的
 * `q.phase += ... * WISP_ADVECT / WISP_NOISE_LEN`（相位多除一次 70）
 * 它一条都抓不到。这里改为真正驱动 `update()`，只从粒子的 `phase` 增量
 * 反推纹路世界速度，把实现锁死。
 *
 * 反推关系：相位直接加进噪声格坐标（`freq = 1/WISP_NOISE_LEN`），
 * 纹路世界平移速度 = 相位速率 / freq。
 */

import { describe, expect, it } from 'vitest';
import {
  VaporField,
  WISP_NOISE_LEN,
  WISP_PHASE_WRAP,
  type VaporParticle
} from '../src/game/fx/VaporField';

const DT = 1 / 60;

/** 发一颗方向/速度已知的粒子并取回来（emit 后它一定在数组末尾）。 */
function emitOne(f: VaporField, speed: number): VaporParticle {
  f.emit({
    count: 1,
    x: 0,
    y: 0,
    angle: 0,
    spread: 0,
    speedMin: speed,
    speedMax: speed,
    lifeMin: 100,
    lifeMax: 100,
    sizeMin: 10,
    sizeMax: 10,
    tint: 0xffffff,
    cosmetic: true
  });
  const p = f.particles[f.particles.length - 1];
  expect(p).toBeDefined();
  return p as VaporParticle;
}

/** 相位增量，跨回绕时补一个周期（回绕是取模语义，不是真实倒退）。 */
function phaseDelta(before: number, after: number): number {
  const d = after - before;
  return d < 0 ? d + WISP_PHASE_WRAP : d;
}

describe('VaporField.update()：相位换算只能做一次', () => {
  it('纹路世界速度 = 更新后的雾体速度（ratio ≈ 1）', () => {
    const f = new VaporField(undefined, 0x5eed1e);
    const p = emitOne(f, 18);

    const before = p.phase;
    f.update(DT, 2);
    const dPhase = phaseDelta(before, p.phase);

    // 用**更新后**的 vx/vy：update() 内已经过阻尼与流场推力，
    // 相位推进用的正是这一帧末的速度（实测 17.41 而非发射时的 18）。
    const speed = Math.hypot(p.vx, p.vy);
    expect(speed).toBeGreaterThan(1);

    const phaseRate = dPhase / DT;
    const patternSpeed = phaseRate / (1 / WISP_NOISE_LEN);
    const ratio = patternSpeed / speed;

    expect(Math.abs(ratio - 1)).toBeLessThan(0.02);
  });

  it('反例锁：若重新引入 `/ WISP_NOISE_LEN`，比值会掉到 1/70', () => {
    const f = new VaporField(undefined, 0x1234);
    const p = emitOne(f, 18);

    const before = p.phase;
    f.update(DT, 2);
    const dPhase = phaseDelta(before, p.phase);

    const speed = Math.hypot(p.vx, p.vy);
    const ratio = dPhase / DT / (1 / WISP_NOISE_LEN) / speed;

    // 多除一次 → 0.0143；少乘一次 → 70。这条断言把「换算只能做一次」
    // 的下界钉死：任何人重新加回第二个 `/ WISP_NOISE_LEN` 都会变红。
    expect(ratio).toBeGreaterThan(0.9);
    expect(ratio).toBeLessThan(1.1);
  });

  it('长跑后 phase 始终落在 [0, WISP_PHASE_WRAP)', () => {
    const f = new VaporField(undefined, 0x99);
    const p = emitOne(f, 260); // 战斗粒子档位上限

    for (let i = 0; i < 2000; i += 1) {
      f.update(DT, 2);
      expect(p.phase).toBeGreaterThanOrEqual(0);
      expect(p.phase).toBeLessThan(WISP_PHASE_WRAP);
    }
    // 粒子仍在（寿命 100 s ≫ 2000 帧），断言才有意义
    expect(p.life).toBeGreaterThan(0);
  });

  it('回绕真的发生且只减一个周期（不丢精度、不倒退）', () => {
    const f = new VaporField(undefined, 0x7);
    const p = emitOne(f, 260);
    p.phase = WISP_PHASE_WRAP - 1e-6;

    f.update(DT, 2);

    expect(p.phase).toBeGreaterThanOrEqual(0);
    expect(p.phase).toBeLessThan(WISP_PHASE_WRAP);
    // 越过边界后应回到接近 0 的位置（单帧增量 ~0.06，远小于一个周期）
    expect(p.phase).toBeLessThan(1);
  });
});

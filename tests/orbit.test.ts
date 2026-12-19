import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  CAPTURE_ANIM,
  ELECTRON_PAIR_LIFETIME,
  MIN_ENEMY_ELECTRONS,
  ORBIT_CAPACITY,
  annihilatePair,
  captureElectron,
  createOrbit,
  orbitVisualParams,
  pickSlotToward
} from '../src/game/combat/orbit';

describe('enemy orbit system', () => {
  it('所有敌人都带电子（旧「单发秒杀不给轨道」规则已删除）', () => {
    for (const electrons of [0, 1, 2, 3, -5, NaN, 0.2]) {
      const orbit = createOrbit(electrons);
      expect(orbit.count).toBeGreaterThanOrEqual(MIN_ENEMY_ELECTRONS);
      expect(orbit.count).toBeLessThanOrEqual(ORBIT_CAPACITY);
    }
  });

  it('电子数落在容量边界内', () => {
    for (const electrons of [2, 3, 5, 8, 300]) {
      const orbit = createOrbit(electrons);
      expect(orbit.count).toBeGreaterThanOrEqual(MIN_ENEMY_ELECTRONS);
      expect(orbit.count).toBeLessThanOrEqual(ORBIT_CAPACITY);
    }
  });

  it('annihilation consumes exactly one electron per valid hit', () => {
    const orbit = createOrbit(4);
    orbit.count = 3;
    expect(annihilatePair(orbit)).toBe(true);
    expect(orbit.count).toBe(2);
    expect(annihilatePair(orbit)).toBe(true);
    expect(orbit.count).toBe(1);
    expect(annihilatePair(orbit)).toBe(true);
    expect(orbit.count).toBe(0);
    // 轨道清空后无法再成对
    expect(annihilatePair(orbit)).toBe(false);
    expect(orbit.count).toBe(0);
  });

  it('capture fills the orbit and inertifies exactly at capacity', () => {
    const orbit = createOrbit(7);
    orbit.count = 0;
    const results = [];
    for (let i = 0; i < ORBIT_CAPACITY; i += 1) {
      results.push(captureElectron(orbit));
    }
    expect(results[ORBIT_CAPACITY - 1].inertified).toBe(true);
    expect(orbit.count).toBe(0);
    expect(orbit.inertCount).toBe(1);
    expect(results.slice(0, ORBIT_CAPACITY - 1).every((r) => !r.inertified)).toBe(true);
  });

  it('targets the orbit electron closest to the attack direction', () => {
    const angles = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
    expect(pickSlotToward(angles, 0)).toBe(0);
    expect(pickSlotToward(angles, Math.PI / 2)).toBe(1);
    expect(pickSlotToward(angles, -Math.PI / 2)).toBe(3);
    // 跨 ±π 边界时仍取角度差最小者
    expect(pickSlotToward(angles, Math.PI * 0.95)).toBe(2);
    expect(pickSlotToward(angles, -Math.PI * 0.95)).toBe(2);
  });

  it('returns -1 when no electron is available for targeting', () => {
    expect(pickSlotToward([], 0)).toBe(-1);
  });

  it('survives 100 consecutive full interaction cycles without anomalies', () => {
    const orbit = createOrbit(7);
    for (let cycle = 0; cycle < 100; cycle += 1) {
      orbit.count = 0;
      let inertified = 0;
      while (inertified === 0) {
        const capture = captureElectron(orbit);
        if (capture.inertified) {
          inertified += 1;
        } else {
          expect(orbit.count).toBeLessThan(ORBIT_CAPACITY);
        }
      }
      expect(orbit.count).toBe(0);
      // 氧化湮灭：逐击成对抵消，N 次击中清空 N 颗
      orbit.count = 5;
      let hits = 0;
      while (annihilatePair(orbit)) {
        hits += 1;
        expect(orbit.count).toBeLessThan(ORBIT_CAPACITY);
      }
      expect(hits).toBe(5);
      expect(orbit.count).toBe(0);
    }
    expect(orbit.inertCount).toBe(100);
  });
});

describe('pair lifetime and capture animation config', () => {
  it('pair exists for a positive bounded lifetime', () => {
    expect(ELECTRON_PAIR_LIFETIME).toBeGreaterThan(0);
    expect(ELECTRON_PAIR_LIFETIME).toBeLessThan(5);
  });

  it('capture animation parameters are valid and configurable', () => {
    expect(CAPTURE_ANIM.flyMs).toBeGreaterThan(0);
    expect(CAPTURE_ANIM.settleMs).toBeGreaterThanOrEqual(CAPTURE_ANIM.flyMs);
    expect(CAPTURE_ANIM.resonateScale).toBeGreaterThan(1);
    expect(typeof CAPTURE_ANIM.flyEase).toBe('string');
    expect(typeof CAPTURE_ANIM.settleEase).toBe('string');
  });
});

describe('player orbit visual states', () => {
  it('idle is the neutral baseline', () => {
    const idle = orbitVisualParams('idle');
    expect(idle.spinMultiplier).toBe(1);
    expect(idle.electronScale).toBe(1);
    expect(idle.jitter).toBe(0);
    expect(idle.flicker).toBe(false);
  });

  it('combat states are visually distinguishable from idle and from each other', () => {
    const idle = orbitVisualParams('idle');
    const states = ['attack', 'hurt', 'lost'] as const;
    const seen = new Set<string>();
    for (const state of states) {
      const params = orbitVisualParams(state);
      expect(params.spinMultiplier).not.toBe(idle.spinMultiplier);
      expect(params.lineAlpha).toBeGreaterThan(idle.lineAlpha);
      expect(params.color).not.toBe(idle.color);
      seen.add(`${params.color}-${params.spinMultiplier}-${params.electronScale}-${params.flicker}`);
    }
    expect(seen.size).toBe(states.length);
  });

  it('hurt and lost states flicker while attack surges without jitter', () => {
    expect(orbitVisualParams('attack').flicker).toBe(false);
    expect(orbitVisualParams('attack').jitter).toBe(0);
    expect(orbitVisualParams('hurt').flicker).toBe(true);
    expect(orbitVisualParams('lost').flicker).toBe(true);
    expect(orbitVisualParams('lost').jitter).toBeGreaterThan(orbitVisualParams('hurt').jitter);
  });

  it('all states keep alpha and scale within renderable bounds', () => {
    for (const state of ['idle', 'attack', 'hurt', 'lost'] as const) {
      const params = orbitVisualParams(state);
      expect(params.lineAlpha).toBeGreaterThan(0);
      expect(params.lineAlpha).toBeLessThanOrEqual(1);
      expect(params.electronScale).toBeGreaterThan(0);
      expect(params.electronAlpha).toBeGreaterThan(0);
    }
  });
});

describe('轨道电子数直接构造（v0.3 纯电子体系）', () => {
  it('电子数直接决定轨道电子数，不再从 maxHp 反推', () => {
    expect(createOrbit(3).count).toBe(3);
    expect(createOrbit(5).count).toBe(5);
    expect(createOrbit(8).count).toBe(8);
  });

  it('容量 8 封顶且下限 3（0/1 颗也补到 params.combat.minEnemyElectrons）', () => {
    expect(createOrbit(10000).count).toBe(ORBIT_CAPACITY);
    expect(createOrbit(0).count).toBe(MIN_ENEMY_ELECTRONS);
    expect(createOrbit(1).count).toBe(MIN_ENEMY_ELECTRONS);
  });

  it('capacity 参数可覆盖默认容量', () => {
    expect(createOrbit(9, 4).count).toBe(4);
  });
});

describe('纯电子生命模型：电子归零 / 填满惰化 = 死亡', () => {
  it('① 氧化态命中 n 次后敌人电子归零（第 n 次命中即判死）', () => {
    const orbit = createOrbit(3);
    let hits = 0;
    while (annihilatePair(orbit)) hits += 1;
    expect(hits).toBe(3);
    expect(orbit.count).toBe(0); // 调用方以 count<=0 触发 breakLayerOrKill
  });

  it('② 还原态注入至容量触发惰化（等价死亡，轨道清空）', () => {
    const orbit = createOrbit(MIN_ENEMY_ELECTRONS); // 容量 8，从下限颗数开始注入
    let last = captureElectron(orbit);
    let injections = 1;
    while (!last.inertified) {
      last = captureElectron(orbit);
      injections += 1;
    }
    expect(injections).toBe(ORBIT_CAPACITY - MIN_ENEMY_ELECTRONS);
    expect(last.inertified).toBe(true);
    expect(orbit.count).toBe(0);
    expect(orbit.inertCount).toBe(1);
  });
});

describe('轨道弧绘制顺序（world 画布清空必须在追加之前）', () => {
  // 回归：ArcBatch 引入时 beginWorld 放在 updateOrbitSystem 里（updateEnemies
  // **之后**），敌人/Boss 轨道弧每帧先画后被清，从未上屏（2026-10-25 真机确诊）。
  // 这里钉住源码结构：清空在 update() 顶部、任何 drawWorld 之前。
  const src = readFileSync('src/game/scenes/GameScene.ts', 'utf8');

  it('beginWorld 在 update() 顶部调用，且先于 updateEnemies（首个 drawWorld 来源）', () => {
    const clearAt = src.indexOf('this.arcBatch?.beginWorld();');
    const enemiesAt = src.indexOf('this.updateEnemies(dt);');
    expect(clearAt).toBeGreaterThan(-1);
    expect(enemiesAt).toBeGreaterThan(-1);
    expect(clearAt, 'beginWorld 必须出现在 updateEnemies 之前').toBeLessThan(enemiesAt);
  });

  it('updateOrbitSystem 不再清空 world 画布（卫星只清前景/后景）', () => {
    const orbitSysAt = src.indexOf('private updateOrbitSystem');
    const nextFnAt = src.indexOf('private ', orbitSysAt + 10);
    const body = src.slice(orbitSysAt, nextFnAt);
    expect(body).not.toContain('.beginWorld()');
    expect(body).toContain('batch.begin()');
  });
});

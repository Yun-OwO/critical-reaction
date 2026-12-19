import { describe, expect, it } from 'vitest';
import type Phaser from 'phaser';
import { HudCache, buildHudSignature } from '../src/game/ui/HudCache';
import { tempColorAt } from '../src/game/scenes/UIScene';

/**
 * 渲染重构 M2（HUD 缓存纹理）的行为测试。
 *
 * 用假场景/假 DynamicTexture 执行真实的 add/flush/destroy 路径：
 * 「移出显示列表」「脏了才重画」「隐藏成员跳过」「SHUTDOWN 清理」都可断言。
 * buildHudSignature 是纯函数，直接测量化粒度。
 */

interface FakeObject {
  type: string;
  visible: boolean;
  destroyed: boolean;
  setVisible(v: boolean): FakeObject;
  destroy(): void;
}

function makeObj(type: string): FakeObject {
  const o: FakeObject = {
    type,
    visible: true,
    destroyed: false,
    setVisible(v: boolean) {
      o.visible = v;
      return o;
    },
    destroy() {
      o.destroyed = true;
    }
  };
  return o;
}

function makeFakeScene() {
  const displayList: FakeObject[] = [];
  const removed: FakeObject[] = [];
  const drawn: FakeObject[] = [];
  let clears = 0;
  let renders = 0;
  let textureDestroyed = false;
  const listeners = new Map<string, Array<() => void>>();
  const events = {
    on: (e: string, fn: () => void) => {
      const list = listeners.get(e) ?? [];
      list.push(fn);
      listeners.set(e, list);
    },
    once: (e: string, fn: () => void) => events.on(e, fn),
    off: (e: string, fn: () => void) => {
      const list = listeners.get(e) ?? [];
      const at = list.indexOf(fn);
      if (at >= 0) list.splice(at, 1);
    },
    emit: (e: string) => {
      for (const fn of listeners.get(e) ?? []) fn();
    }
  };
  const img: { destroyed: boolean; setOrigin(): unknown; setDepth(): unknown; destroy(): void } = {
    destroyed: false,
    setOrigin: () => img,
    setDepth: () => img,
    destroy: () => {
      img.destroyed = true;
    }
  };
  const scene = {
    events,
    children: {
      remove(o: unknown) {
        const at = displayList.indexOf(o as FakeObject);
        if (at >= 0) displayList.splice(at, 1);
        removed.push(o as FakeObject);
      }
    },
    textures: {
      exists: () => false,
      remove: () => {},
      addDynamicTexture: () => ({
        clear: () => {
          clears += 1;
        },
        draw: (o: unknown) => {
          drawn.push(o as FakeObject);
        },
        render: () => {
          renders += 1;
        },
        destroy: () => {
          textureDestroyed = true;
        }
      })
    },
    add: {
      image: () => img
    }
  } as unknown as Phaser.Scene;
  return {
    scene,
    displayList,
    removed,
    drawn,
    stats: () => ({ clears, renders, textureDestroyed, imageDestroyed: img.destroyed }),
    emit: events.emit
  };
}

function setup() {
  const f = makeFakeScene();
  const cache = new HudCache(f.scene, 'ui-hud-cache', 1920, 864, 11.9);
  return { cache, ...f };
}

describe('HudCache 成员管理', () => {
  it('add() 把成员移出显示列表（主渲染通道不再遍历它）', () => {
    const { cache, removed } = setup();
    const o = makeObj('Rectangle');
    cache.add(o as never);
    expect(removed).toContain(o);
    expect(removed.length).toBe(1);
  });

  it('flush 结束必须显式 render()（dt.draw 只排队，漏掉 = 命令堆积、内容陈旧）', () => {
    const { cache, emit } = setup();
    cache.add(makeObj('Rectangle') as never);
    emit('prerender');
    expect(cache['texture']).toBeDefined();
    const s1 = (cache as unknown as { scene: unknown } && null) || null;
    void s1;
    // 通过 stats 校验（同一 fixture 的 stats 闭包）
    const stats = setup();
    stats.cache.add(makeObj('Rectangle') as never);
    stats.emit('prerender');
    const afterFirst = stats.stats().renders;
    expect(afterFirst).toBeGreaterThanOrEqual(1);
    // 非脏帧不再 render
    stats.emit('prerender');
    expect(stats.stats().renders).toBe(afterFirst);
  });

  it('flush 在 PRE_RENDER 时执行：clear + 可见成员逐个盖章', () => {
    const { cache, drawn, emit } = setup();
    const a = cache.add(makeObj('Rectangle') as never);
    cache.add(makeObj('BitmapText') as never);
    const hidden = makeObj('Text');
    hidden.setVisible(false);
    cache.add(hidden as never);
    emit('prerender');
    expect(drawn).toEqual([a, expect.any(Object)]);
    expect(drawn).not.toContain(hidden);
    void a;
  });

  it('非脏帧零重画（clear/draw 都不再调用）', () => {
    const { cache, drawn, emit } = setup();
    cache.add(makeObj('Rectangle') as never);
    emit('prerender');
    const drawnAfterFirst = drawn.length;
    emit('prerender');
    emit('prerender');
    expect(drawn.length).toBe(drawnAfterFirst);
  });

  it('markDirty 后下一帧重画全部成员', () => {
    const { cache, drawn, emit } = setup();
    cache.add(makeObj('Rectangle') as never);
    emit('prerender');
    const first = drawn.length;
    expect(first).toBe(1);
    cache.markDirty();
    emit('prerender');
    expect(drawn.length).toBe(2);
  });

  it('SHUTDOWN：解除挂钩、销毁纹理/呈现 Image/全部成员（移出显示列表的成员不会被场景销毁）', () => {
    const { cache, scene, drawn, emit, stats } = setup();
    const member = makeObj('Rectangle');
    cache.add(member as never);
    emit('shutdown');
    expect(stats().textureDestroyed).toBe(true);
    expect(stats().imageDestroyed).toBe(true);
    expect(member.destroyed).toBe(true);
    const drawnAt = drawn.length;
    cache.markDirty();
    emit('prerender');
    expect(drawn.length).toBe(drawnAt);
    void scene;
  });
});

describe('buildHudSignature 量化粒度（纯函数）', () => {
  const base = {
    charge: 100, chargeCapacity: 106, shieldCharge: 0, valence: 1, maxValence: 5,
    freeElectrons: 0, maxFreeElectrons: 5, mode: 'reduced', coupons: 0,
    temperature: 20, samples: 0, bagCapacity: 120, carriedGearCount: 0,
    reactionLayers: 0, location: '第一层 · 反应室', wave: '', boonChipKey: '', bossSig: ''
  };

  it('温度 0.5° 桶内的抖动不触发重画，跨桶触发（round 边界在 .25/.75）', () => {
    const a = buildHudSignature({ ...base, temperature: 20.1 });
    const b = buildHudSignature({ ...base, temperature: 20.2 });
    expect(a).toBe(b);
    const c = buildHudSignature({ ...base, temperature: 20.3 });
    expect(a).not.toBe(c);
  });

  it('定位/波次读数进签名（换层换房换波才重画，冲刺冷却不再参与）', () => {
    expect(buildHudSignature({ ...base }))
      .toBe(buildHudSignature({ ...base }));
    // 层/房间变了必须重画
    expect(buildHudSignature({ ...base, location: '第二层 · 酸性池' }))
      .not.toBe(buildHudSignature(base));
    // 波次后缀变了必须重画
    expect(buildHudSignature({ ...base, wave: '波 1/2' }))
      .not.toBe(buildHudSignature(base));
  });

  it('电荷/护盾按 0.1 粒度进签名（与一位小数显示一致）', () => {
    // 0.1 桶内抖动同一签
    expect(buildHudSignature({ ...base, charge: 99.2 }))
      .toBe(buildHudSignature({ ...base, charge: 99.24 }));
    // 跨 0.1 桶不同签
    expect(buildHudSignature({ ...base, charge: 99.2 }))
      .not.toBe(buildHudSignature({ ...base, charge: 99.4 }));
    // 护盾 0.1 与 0.4 落在不同 0.1 桶（不再被向上取整抹平）
    expect(buildHudSignature({ ...base, shieldCharge: 0.1 }))
      .not.toBe(buildHudSignature({ ...base, shieldCharge: 0.4 }));
    expect(buildHudSignature({ ...base, shieldCharge: 0.1 }))
      .toBe(buildHudSignature({ ...base, shieldCharge: 0.14 }));
  });

  it('每个驱动字段都参与签名（改任一字段必变）', () => {
    const keys = Object.keys(base) as Array<keyof typeof base>;
    for (const k of keys) {
      const v = base[k];
      const alt = typeof v === 'number' ? v + 1 : `${v}x`;
      const mutated = { ...base, [k]: alt };
      expect(buildHudSignature(mutated), `字段 ${k} 应参与签名`).not.toBe(buildHudSignature(base));
    }
  });
});

describe('tempColorAt 温度连续渐变（用户 2026-10-25）', () => {
  // 冷 0x67e8f9 → 稳 0x5cffb1 → 过热 0xfde047 → 临界 0xff8a4c → 熔毁 0xff4d6d
  it('锚点温度精确命中档位色', () => {
    expect(tempColorAt(0)).toBe(0x67e8f9);
    expect(tempColorAt(20)).toBe(0x5cffb1);
    expect(tempColorAt(60)).toBe(0xfde047);
    expect(tempColorAt(80)).toBe(0xff8a4c);
    expect(tempColorAt(95)).toBe(0xff4d6d);
    expect(tempColorAt(100)).toBe(0xff4d6d);
  });

  it('档位间连续插值（无跳变）且越热越红', () => {
    const mid = tempColorAt(40); // 稳↔过热中点：绿黄之间
    const r = (mid >> 16) & 0xff, g = (mid >> 8) & 0xff;
    expect(r).toBeGreaterThan(0x5c); // 比稳态更红
    expect(g).toBeLessThan(0xff);
    // 60→80 之间：红分量单调上升
    expect(((tempColorAt(70) >> 16) & 0xff)).toBeGreaterThan(((tempColorAt(62) >> 16) & 0xff));
    // 越界夹紧
    expect(tempColorAt(-5)).toBe(tempColorAt(0));
    expect(tempColorAt(120)).toBe(tempColorAt(100));
  });
});

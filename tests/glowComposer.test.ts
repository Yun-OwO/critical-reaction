import Phaser from 'phaser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlowComposer, resolvePlans } from '../src/game/visual/GlowComposer';
import { setVisualQuality } from '../src/game/visual/quality';
import { notifySettingsChanged, toggleSetting } from '../src/game/state/SettingsState';

/** 记录被创建的物件，便于断言尺寸/滤镜/可见性。 */
interface FakeImage {
  type: 'Image';
  textureKey: string;
  x: number;
  y: number;
  originX: number;
  depthValue: number;
  blendMode: number;
  alphaValue: number;
  visible: boolean;
  destroyed: boolean;
  displayW: number;
  displayH: number;
  setDisplaySize(w: number, h: number): FakeImage;
  setAlpha(a: number): FakeImage;
  setVisible(v: boolean): FakeImage;
  setOrigin(x: number, y: number): FakeImage;
  setDepth(d: number): FakeImage;
  setBlendMode(m: number): FakeImage;
  enableFilters(): FakeImage;
  destroy(): void;
  filters: { internal: FakeFilterList | null };
}

interface FakeFilterList {
  thresholds: Array<{ edge1: number; edge2: number; setEdge(a: number, b: number): void }>;
  blurs: Array<{ quality: number; x: number; y: number; steps: number; strength: number; color: number }>;
  addThreshold(a: number, b: number): unknown;
  addBlur(quality: number, x: number, y: number, strength: number, color: number, steps: number): unknown;
}

function makeScene(scaleW = 1920, scaleH = 900) {
  const created: FakeImage[] = [];
  const captures: Array<{ key: string; depth: number; visible: boolean; destroyed: boolean; setDepth(d: number): unknown; setVisible(v: boolean): unknown }> = [];
  let forceComposite = false;
  const events = { once: vi.fn(), off: vi.fn() };

  const liveKeys = new Set<string>();
  const makeImage = (key: string): FakeImage => {
    const thresholds: FakeFilterList['thresholds'] = [];
    const blurs: FakeFilterList['blurs'] = [];
    const list: FakeFilterList = {
      thresholds,
      blurs,
      addThreshold(a: number, b: number) {
        const t = { edge1: a, edge2: b, setEdge(x: number, y: number) { t.edge1 = x; t.edge2 = y; } };
        thresholds.push(t);
        return t;
      },
      addBlur(quality: number, x: number, y: number, strength: number, color: number, steps: number) {
        const b = { quality, x, y, steps, strength, color };
        blurs.push(b);
        return b;
      }
    };
    const img: FakeImage = {
      type: 'Image', textureKey: key, x: 0, y: 0, originX: 0, depthValue: 0, blendMode: 0,
      alphaValue: 1, visible: true, destroyed: false, displayW: scaleW, displayH: scaleH,
      filters: { internal: null },
      setDisplaySize(w: number, h: number) { img.displayW = w; img.displayH = h; return img; },
      setAlpha(a: number) { img.alphaValue = a; return img; },
      setVisible(v: boolean) { img.visible = v; return img; },
      setOrigin(x: number) { img.originX = x; return img; },
      setDepth(d: number) { img.depthValue = d; return img; },
      setBlendMode(m: number) { img.blendMode = m; return img; },
      enableFilters() { img.filters.internal = list; return img; },
      destroy() { img.destroyed = true; }
    };
    created.push(img);
    return img;
  };

  const removedKeys: string[] = [];
  const scene = {
    scene: { key: 'GameScene' },
    game: { renderer: { type: Phaser.WEBGL } },
    sys: { textures: { exists: (k: string) => liveKeys.has(k), remove: (k: string) => { liveKeys.delete(k); removedKeys.push(k); } } },
    scale: { width: scaleW, height: scaleH },
    cameras: { main: { setForceComposite(v: boolean) { forceComposite = v; } } },
    events,
    add: {
      image: (_x: number, _y: number, key: string) => makeImage(key),
      captureFrame: (key: string) => {
        const c = {
          key, depth: 0, visible: true, destroyed: false, captureTexture: { key },
          setDepth(d: number) { c.depth = d; return c; },
          setVisible(v: boolean) { c.visible = v; return c; },
          destroy() { c.destroyed = true; }
        };
        liveKeys.add(key);
        captures.push(c);
        return c;
      }
    }
  } as unknown as Phaser.Scene;

  return { scene, created, captures, isComposite: () => forceComposite, events, liveKeys, removedKeys };
}

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v) });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('T05 共享双尺度辉光：尺度计划', () => {
  it('近 1/2、远 1/4 缓冲，权重固定 0.35 / 0.65', () => {
    const plans = resolvePlans('high');
    expect(plans.map((p) => [p.id, p.divisor, p.blendAmount])).toEqual([
      ['near', 2, 0.35],
      ['far', 4, 0.65]
    ]);
  });

  it('远层阈值低于近层（共享缓冲结构下远层要吃进更多像素才铺得开）', () => {
    const [near, far] = resolvePlans('high');
    expect(far.threshold).toBeLessThan(near.threshold);
  });

  it('低档只保留近层，但依然看得见宽范围辉光（不删远光）', () => {
    const plans = resolvePlans('low');
    expect(plans).toHaveLength(1);
    expect(plans[0].id).toBe('near');
    expect(plans[0].blurSteps).toBeGreaterThan(0);
  });

  it('画质档只改半径/步数/质量，不改权重（否则档位会变成亮度档）', () => {
    for (const tier of ['low', 'medium', 'high'] as const) {
      for (const p of resolvePlans(tier)) expect(p.blendAmount).toBeCloseTo(p.id === 'near' ? 0.35 : 0.65, 6);
    }
  });
});

describe('T05 GlowComposer：共享源 + 生命周期', () => {
  it('只抓一次帧，近/远两个四边形共用同一张源纹理（共享缓冲，无二次曝光）', () => {
    setVisualQuality('high');
    const { scene, created, captures, isComposite } = makeScene();
    const glow = new GlowComposer(scene);
    glow.attach();
    expect(isComposite()).toBe(true);
    expect(captures).toHaveLength(1);
    const quads = created.filter((c) => c.textureKey === captures[0].key);
    expect(quads).toHaveLength(2);
    expect(new Set(quads.map((q) => q.textureKey)).size).toBe(1);
    // 两个尺度都是 ADD 合成，且各自只读同一张抓帧纹理
    for (const q of quads) expect(q.blendMode).toBe(Phaser.BlendModes.ADD);
    glow.destroy();
  });

  it('不使用相机 AddEffectBloom（旧链与新链并存会双曝光）', () => {
    setVisualQuality('high');
    const addBloom = vi.spyOn(Phaser.Actions, 'AddEffectBloom');
    const { scene } = makeScene();
    const glow = new GlowComposer(scene);
    glow.attach();
    expect(addBloom).not.toHaveBeenCalled();
    glow.destroy();
  });

  it('缓冲尺寸按 1/2 与 1/4 落在物件包围盒上（internal 滤镜跑在物件尺寸上）', () => {
    setVisualQuality('high');
    const { scene, created } = makeScene(1920, 900);
    const glow = new GlowComposer(scene);
    glow.attach();
    const sizes = created.map((c) => `${c.displayW}x${c.displayH}`).sort();
    expect(sizes).toEqual(['480x225', '960x450']);
    const info = glow.describePasses();
    expect(info.scales).toHaveLength(2);
    expect(info.scales.some((s) => s.includes('1/2)'))).toBe(true);
    expect(info.scales.some((s) => s.includes('1/4)'))).toBe(true);
    glow.destroy();
  });

  it('用户开关实时生效：关掉后两个四边形与抓帧都停画', () => {
    setVisualQuality('high');
    const { scene, created, captures } = makeScene();
    const glow = new GlowComposer(scene);
    glow.attach();
    toggleSetting('bloom');
    expect(created.every((c) => !c.visible)).toBe(true);
    expect(captures[0].visible).toBe(false);
    toggleSetting('bloom');
    expect(created.every((c) => c.visible)).toBe(true);
    expect(captures[0].visible).toBe(true);
    glow.destroy();
  });

  it('画质档切换重建四边形，低档退化为单尺度', () => {
    setVisualQuality('high');
    const { scene, created } = makeScene();
    const glow = new GlowComposer(scene);
    glow.attach();
    expect(created).toHaveLength(2);
    setVisualQuality('low');
    notifySettingsChanged();
    const live = created.filter((c) => !c.destroyed);
    expect(live).toHaveLength(1);
    glow.destroy();
  });

  it('内部分辨率变化后按新尺寸重建缓冲', () => {
    setVisualQuality('high');
    const { scene, created } = makeScene(1920, 900);
    const glow = new GlowComposer(scene);
    glow.attach();
    glow.resize(900, 1920);
    const sizes = created.map((c) => `${c.displayW}x${c.displayH}`).sort();
    expect(sizes).toEqual(['225x480', '450x960']);
    glow.destroy();
  });

  it('销毁后清理自己的物件，且重复销毁安全', () => {
    setVisualQuality('high');
    const { scene, created, captures } = makeScene();
    const glow = new GlowComposer(scene);
    glow.attach();
    glow.destroy();
    glow.destroy();
    expect(created.every((c) => c.destroyed)).toBe(true);
    expect(captures[0].destroyed).toBe(true);
  });

  it('抓帧纹理键每场景唯一，销毁时从纹理管理器摘掉（否则下一场景拿到 null 纹理）', () => {
    setVisualQuality('high');
    const f = makeScene();
    const glow = new GlowComposer(f.scene);
    glow.attach();
    const key = f.captures[0].key;
    expect(key).toContain('GameScene');
    expect(f.liveKeys.has(key)).toBe(true);
    glow.destroy();
    // CaptureFrame 自身不会摘 GL 纹理；不手动 remove 的话
    // 大厅→战斗切换时 addGLTexture 会返回 null，四边形改为采样上一场景的僵死纹理
    expect(f.removedKeys).toContain(key);
    expect(f.liveKeys.has(key)).toBe(false);
  });

  it('未 attach 前不创建任何物件（场景还没建好时不能提前抓帧）', () => {
    setVisualQuality('high');
    const { scene, created, captures } = makeScene();
    const glow = new GlowComposer(scene);
    notifySettingsChanged();
    expect(created).toHaveLength(0);
    expect(captures).toHaveLength(0);
    glow.destroy();
  });
});
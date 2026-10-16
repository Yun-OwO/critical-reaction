import Phaser from 'phaser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GlowComposer, GLOW_ENABLED_CHANGED, GLOW_SOURCE_READY, resolvePlans } from '../src/game/visual/GlowComposer';
import { setVisualQuality } from '../src/game/visual/quality';
import { toggleSetting } from '../src/game/state/SettingsState';

interface FakeCapture {
  key: string;
  depth: number;
  visible: boolean;
  destroyed: boolean;
  captureTexture: { key: string } | null;
  setDepth(d: number): FakeCapture;
  setVisible(v: boolean): FakeCapture;
  destroy(): void;
}

function makeScene() {
  const captures: FakeCapture[] = [];
  const liveKeys = new Set<string>();
  const removedKeys: string[] = [];
  let forceComposite = false;
  const gameEvents = new Phaser.Events.EventEmitter();
  const sceneEvents = { once: vi.fn(), off: vi.fn(), emit: vi.fn() };

  const scene = {
    scene: { key: 'GameScene' },
    game: { renderer: { type: Phaser.WEBGL }, events: gameEvents },
    scale: { width: 1920, height: 900 },
    cameras: { main: { setForceComposite(v: boolean) { forceComposite = v; } } },
    events: sceneEvents,
    sys: {
      events: sceneEvents,
      textures: {
        exists: (k: string) => liveKeys.has(k),
        remove: (k: string) => { liveKeys.delete(k); removedKeys.push(k); }
      }
    },
    add: {
      captureFrame: (key: string) => {
        const c: FakeCapture = {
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

  return { scene, captures, liveKeys, removedKeys, isComposite: () => forceComposite, gameEvents, sceneEvents };
}

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v) });
  setVisualQuality('high');
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('T05 尺度计划（转发到 BloomComposer）', () => {
  it('近 1/2、远 1/4 缓冲，权重固定 0.35 / 0.65', () => {
    const plans = resolvePlans('high');
    expect(plans.map(p => [p.id, p.divisor, p.blendAmount])).toEqual([
      ['near', 2, 0.35],
      ['far', 4, 0.65]
    ]);
  });

  it('低档只有近层', () => {
    expect(resolvePlans('low')).toHaveLength(1);
  });
});

describe('T05 抓帧端：共享源与生命周期', () => {
  it('抓一次帧、键带场景名、相机强制合成', () => {
    const f = makeScene();
    const glow = new GlowComposer(f.scene);
    glow.attach();
    expect(f.isComposite()).toBe(true);
    expect(f.captures).toHaveLength(1);
    expect(f.captures[0].key).toBe('glow-src:GameScene');
    // CaptureFrame 放在主相机最后一层：它会打断同一相机后续绘制
    expect(f.captures[0].depth).toBe(Number.MAX_SAFE_INTEGER);
    glow.destroy();
  });

  it('注册失败（键被占用 → captureTexture 为 null）时不留下半成品', () => {
    const f = makeScene();
    const orig = f.scene.add.captureFrame;
    (f.scene.add as unknown as { captureFrame: unknown }).captureFrame = (key: string) => {
      const c = orig(key) as FakeCapture;
      c.captureTexture = null;
      return c;
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const glow = new GlowComposer(f.scene);
    glow.attach();
    expect(warn).toHaveBeenCalled();
    expect(f.captures[0].destroyed).toBe(true);
    expect(f.liveKeys.size).toBe(0);
    glow.destroy();
  });

  it('销毁时把 GL 纹理从管理器摘掉（否则下一场景注册会拿到 null）', () => {
    const f = makeScene();
    const glow = new GlowComposer(f.scene);
    glow.attach();
    glow.destroy();
    expect(f.removedKeys).toContain('glow-src:GameScene');
    expect(f.liveKeys.has('glow-src:GameScene')).toBe(false);
  });

  it('用户开关实时停画抓帧并广播状态（合成端据此停画四边形）', () => {
    const f = makeScene();
    const seen: boolean[] = [];
    f.gameEvents.on(GLOW_ENABLED_CHANGED, (v: boolean) => seen.push(v));
    const ready: string[] = [];
    f.gameEvents.on(GLOW_SOURCE_READY, (k: string) => ready.push(k));
    const glow = new GlowComposer(f.scene);
    glow.attach();
    expect(ready).toEqual(['glow-src:GameScene']);
    expect(f.captures[0].visible).toBe(true);
    toggleSetting('bloom');
    expect(f.captures[0].visible).toBe(false);
    expect(seen).toEqual([true, false]); // attach 时的初始 true，再是关掉的 false
    toggleSetting('bloom');
    expect(f.captures[0].visible).toBe(true);
    glow.destroy();
  });

  it('未 attach 前设置变化不产生任何物件', () => {
    const f = makeScene();
    const glow = new GlowComposer(f.scene);
    toggleSetting('bloom');
    toggleSetting('bloom');
    expect(f.captures).toHaveLength(0);
    glow.destroy();
  });

  it('重复销毁安全', () => {
    const f = makeScene();
    const glow = new GlowComposer(f.scene);
    glow.attach();
    glow.destroy();
    glow.destroy();
    expect(f.captures[0].destroyed).toBe(true);
  });
});
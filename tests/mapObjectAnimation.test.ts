import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { MotifFx } from '../src/game/fx/kit/MotifFx';
import { P } from '../src/config/params';
import { FIELD_TEXTURE_SCALE } from '../src/game/visual/fieldScale';

const read = (path: string): string => readFileSync(path, 'utf8');

describe('地图物件关键帧动画与新纹理', () => {
  it('Phaser 属性轨道按 Catmull 关键帧采样，并在目标销毁时停止', () => {
    const stop = vi.fn();
    let destroyed: (() => void) | undefined;
    const configs: Array<Record<string, any>> = [];
    const add = vi.fn((config: Record<string, any>) => {
      configs.push(config);
      return { stop };
    });
    const once = vi.fn((_event: string, callback: () => void) => { destroyed = callback; });
    const target = { x: 0, y: 0, angle: 0, once };
    const scene = { tweens: { add } } as unknown as import('phaser').Scene;
    const fx = new MotifFx(scene, { real: () => 0.5 });

    fx.interpolate(target, { x: [0, 2, 0], alpha: [0.3, 1, 0.3] }, { durationMs: 900 });

    const config = configs[0];
    expect(config.repeat).toBe(-1);
    expect(config.interpolation).toBe('catmull');
    expect(config.props.x).toEqual([0, 2, 0]);
    expect(target.once).toHaveBeenCalledWith('destroy', expect.any(Function));
    destroyed?.();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('MotifFx 使用 Phaser Catmull 属性插值，循环驱动而非生成高帧率位图', () => {
    const motif = read('src/game/fx/kit/MotifFx.ts');
    expect(motif).toMatch(/public interpolate\(/);
    expect(motif).toMatch(/interpolation:\s*'catmull'/);
    expect(motif).toMatch(/repeat:\s*-1/);
    expect(motif).toMatch(/this\.scene\.tweens\.add\(\{/);
  });

  it('地图门/宝箱/站点中心识别件有平滑关键帧，水池与指示灯保留呼吸反馈', () => {
    const stations = read('src/game/visual/Stations.ts');
    expect(stations).toMatch(/animate\.interpolate\(icon/);
    expect(stations).toMatch(/x:\s*\[x,\s*x\s*\+\s*1\.2/);
    expect(stations).toMatch(/y:\s*\[iconY,\s*iconY\s*-\s*2\.2/);
    expect(stations).toMatch(/animate\.breathe\(pad/);
    expect(stations).toMatch(/animate\.breathe\(lampGlow/);
  });

  it('宝箱装饰纹理是粗轮廓且带流动线，烘焙并接到可动画地图图标', () => {
    const svg = read('assets/sprites/icons/map-chest.svg');
    const loader = read('src/game/utils/AssetLoader.ts');
    const game = read('src/game/scenes/GameScene.ts');
    expect(svg).toMatch(/data-flow=/);
    expect(svg).toMatch(/stroke-width="(?:3|4)(?:\.\d+)?"/);
    expect(loader).toContain("scene.load.svg('map-chest'");
    expect(game).toMatch(/animateField\(scene\.add\.image\(ix, iy, 'map-chest'\)\)/);
    expect(game).toContain("customIcon: (scene, ix, iy, size) => animateField");
  });

  it('地图物件纹理共享主角 1.2x 缩放，靠近时不丢失基准倍率', () => {
    const stations = read('src/game/visual/Stations.ts');
    const player = read('src/game/visual/playerField.ts');
    const game = read('src/game/scenes/GameScene.ts');
    const gear = read('src/game/visual/gearDropField.ts');

    expect(FIELD_TEXTURE_SCALE).toBe(1.2);
    expect(P.world.fieldTextureScale).toBe(1.2);
    expect(player).toContain('spriteScale: FIELD_TEXTURE_SCALE');
    expect(stations).toContain('iconSize * FIELD_TEXTURE_SCALE');
    expect(stations).toContain('iconBaseScale * (near ? 1.05 : 1)');
    expect(game).toContain('size * 1.15');
    expect(game).toContain('96 * FIELD_TEXTURE_SCALE');
    expect(gear).toContain('70 * FIELD_TEXTURE_SCALE');
  });

  it('撤离门内有 4px 粗扫描栅，沿可往返路径插值并随房间清理', () => {
    const game = read('src/game/scenes/GameScene.ts');
    expect(game).toMatch(/const extractionScan = this\.add\.graphics\(\)/);
    expect(game).toMatch(/extractionScan\.lineStyle\(4,/);
    expect(game).toMatch(/motif\.interpolate\(extractionScan/);
    expect(game).toMatch(/extractionScan\);/);
  });

  it('地表瓦片保留 2:1 对齐投影并经 bakeTerrainLayer 静态烘焙，避免数百块 Image 或常驻补间', () => {
    const game = read('src/game/scenes/GameScene.ts');
    expect(game).toMatch(/bakeTerrainLayer\(this,\s*terrain,/);
    expect(game).not.toMatch(/tileImg|setRotation\(tile\.rot\)|motif\.interpolate\(tileImg/);
  });

  it('新纹理 field manifest 与烘焙资产存在且尺寸一致', () => {
    const manifest = JSON.parse(read('src/game/visual/fieldSheets.json')) as Record<string, { width: number; height: number; frames: number; cols: number; duration: number; pages: Array<{ frameStart: number; frames: number; cols: number }> }>;
    expect(manifest['map-chest']).toMatchObject({ width: 96, height: 96, frames: 108, cols: 11, duration: 1800 });
    expect(manifest['map-chest'].pages).toEqual([{ frameStart: 0, frames: 108, cols: 11 }]);
    expect(manifest['room-combat'].frames / manifest['room-combat'].duration * 1000).toBeGreaterThanOrEqual(60);
    expect(manifest['boon-pickup'].frames / manifest['boon-pickup'].duration * 1000).toBeGreaterThanOrEqual(60);
    const bytes = readFileSync('assets/fields/map-chest.webp');
    expect(bytes.toString('ascii', 8, 16)).toBe('WEBPVP8X');
    expect(bytes.readUIntLE(24, 3) + 1).toBe(manifest['map-chest'].cols * manifest['map-chest'].width);
  });
});

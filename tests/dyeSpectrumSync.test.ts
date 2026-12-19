import { describe, expect, it } from 'vitest';
import { SPECTRUM_COLORS } from '../src/game/visual/palette';
import { readUiSource } from './helpers/uiSource';

/**
 * 染色台光谱带与数据层同步（防漂移）。
 *
 * `index.html` 的 `.dye-spectrum-band` 是手写的渐变色标，不从 `SPECTRUM_COLORS`
 * 生成；改染料色值时若忘了同步 CSS，光谱条会和同一控件里的色点对不上（#81）。
 * 这里把两侧对齐钉死（只有横屏一份：本作强制横屏，竖屏适配已删除）。
 */

const HTML = readUiSource();

/** 取所有含渐变的 `.dye-spectrum-band` 声明块，忽略只有尺寸的覆盖块。 */
function spectrumBandBodies(): string[] {
  return [...HTML.matchAll(/\.dye-spectrum-band\s*\{([^}]*)\}/g)]
    .map((m) => m[1])
    .filter((body) => body.includes('linear-gradient'));
}

/** 数据层色值（number）→ CSS 大写十六进制。 */
function cssHex(value: number): string {
  return `#${value.toString(16).padStart(6, '0').toUpperCase()}`;
}

const UV = cssHex(SPECTRUM_COLORS.D08.color); // 紫外，100% 端
const IR = cssHex(SPECTRUM_COLORS.D09.color); // 红外，10% 端
const STALE = ['#6A0DAD', '#991B1B'];

describe('染色台光谱带：CSS 色标与 SPECTRUM_COLORS 同步', () => {
  it('只有横屏那一份色带（本作强制横屏，竖屏覆盖已于 2026-12-12 删除）', () => {
    expect(spectrumBandBodies()).toHaveLength(1);
    // 竖屏适配不该偷偷回来：游戏是 landscape 锁定的（AndroidManifest screenOrientation=userLandscape）
    expect(HTML).not.toMatch(/orientation:\s*portrait/);
  });

  it('色标使用 D08/D09 的数据色，且停在原来的 100% / 10% 位置', () => {
    for (const body of spectrumBandBodies()) {
      expect(body).toContain(`${UV} 100%`);
      expect(body).toContain(`${IR} 10%`);
    }
  });

  it('不再残留旧色值 #6A0DAD / #991B1B', () => {
    for (const body of spectrumBandBodies()) {
      for (const stale of STALE) {
        expect(body.toUpperCase()).not.toContain(stale);
      }
    }
  });

  it('其余 7 个色标与光谱色板一致（防止顺手改错相邻色）', () => {
    const expected = ['D01', 'D02', 'D03', 'D04', 'D05', 'D06', 'D07'].map((id) =>
      cssHex(SPECTRUM_COLORS[id].color)
    );
    for (const body of spectrumBandBodies()) {
      const stops = [...body.toUpperCase().matchAll(/#[0-9A-F]{6} \d+%/g)].map((m) => m[0]);
      expect(stops).toHaveLength(10);
      expect(stops.map((s) => s.split(' ')[0])).toEqual(
        expect.arrayContaining(expected)
      );
    }
  });
});

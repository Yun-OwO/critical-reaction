import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT, readUiCss, readIndexHtml } from './helpers/uiSource';

/**
 * 本作**强制横屏**（用户 2026-12-12 重申：「不要适配竖屏手机，此游戏强制横屏」）。
 *
 * 这条规则以前被违反过：染色台、升级三选一、启动页按钮各写过一份
 * `@media (orientation: portrait)` 分支，实机上永远走不到，却要跟着主样式一起维护。
 * 现在把它们删了，这里钉住三件事：
 *   1. 样式里不再出现竖屏媒体查询（含内联首帧样式）；
 *   2. 原生壳与运行时都真的锁了横屏（否则规则就是空话）；
 *   3. 预览页的视口预设只有横屏（预览页是改样式的第一现场，不能反过来诱导竖屏适配）。
 */

const STYLE_DIR = resolve(ROOT, 'src/ui/styles');
const MANIFEST = readFileSync(resolve(ROOT, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
const MENU = readFileSync(resolve(ROOT, 'src/ui/Menu.ts'), 'utf8');
const PREVIEW = readFileSync(resolve(ROOT, 'src/ui/preview/main.ts'), 'utf8');
const MAIN = readFileSync(resolve(ROOT, 'src/main.ts'), 'utf8');

describe('强制横屏', () => {
  it('样式里没有竖屏媒体查询', () => {
    const all = readUiCss() + readIndexHtml();
    const portrait = [...all.matchAll(/@media[^{]*orientation:\s*portrait[^{]*\{/g)].map((m) => m[0]);
    expect(portrait, `竖屏媒体查询应当不存在：${portrait.join(' | ')}`).toEqual([]);
    // 也不允许用宽高比反推竖屏
    expect(all).not.toMatch(/@media[^{]*\(max-aspect-ratio/);
  });

  it('每个样式文件都不含 portrait 字样（注释里提到也不行，避免有人照着抄回来）', () => {
    for (const file of readdirSync(STYLE_DIR).filter((f) => f.endsWith('.css'))) {
      const text = readFileSync(resolve(STYLE_DIR, file), 'utf8');
      expect(text, `${file} 里还有 portrait`).not.toMatch(/orientation:\s*portrait/);
    }
  });

  it('原生壳锁定横屏', () => {
    expect(MANIFEST).toMatch(/android:screenOrientation="userLandscape"/);
  });

  it('运行时也尝试锁横屏（浏览器/PWA 场景），且启动时就锁一次', () => {
    expect(MENU).toMatch(/orientation\.lock\('landscape'\)/);
    expect(MAIN, 'main.ts 启动时应调用 lockLandscapeOrientation()').toMatch(/lockLandscapeOrientation\(\);/);
  });

  it('预览页只给横屏视口预设', () => {
    const presets = [...PREVIEW.matchAll(/data-view="(\d+)x(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(presets.length).toBeGreaterThanOrEqual(3);
    for (const [w, h] of presets) {
      expect(w, `预设 ${w}×${h} 是竖屏`).toBeGreaterThan(h);
    }
  });
});

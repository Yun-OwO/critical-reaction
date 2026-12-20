import { ICON_PATHS } from './iconPaths';
import { ICON_LAYERS } from './iconPaths';

/**
 * 内置几何图标纹理（T12 / 规格 R21）
 *
 * ## 为什么不用 Phaser 的 `load.svg`
 *
 * 实测（`tools/browser-smoke.mjs`）：Phaser 的 `SVGFile.onProcess` 在本项目
 * 环境下对全部 25 个图标抛 `Cannot read properties of undefined (reading
 * 'hasAttribute')`，且**一个纹理都没建成**（`textures.exists('icon:merchant')`
 * 为 false）。定位到的代码是：
 *
 *   xml = parser.parseFromString(text, 'text/xml');
 *   var svgXML = xml.getElementsByTagName('svg')[0];
 *   var hasViewBox = svgXML.hasAttribute('viewBox');   // ← svgXML 为 undefined
 *
 * 文件本身没问题（XHR 200、`image/svg+xml`、独立 parseFromString 也成功），
 * 是 Phaser 加载链路内部拿到的文本无效。改 loader 配置属于绕开引擎内部行为，
 * 不稳妥；而且这条链路一坏就是**静默丢图标**——比 Emoji 还糟。
 *
 * ## 采用的方案：Path2D + Canvas 纹理
 *
 * 浏览器原生 `new Path2D(svgPathData)` 直接吃 SVG path 字符串，
 * 于是路径数据（`iconPaths.ts`）可以是唯一真实来源，且：
 *   - 不经过任何资源加载器，不会在打包/路径/时序上出问题；
 *   - 生成的是普通 Canvas 纹理，Phaser 用起来与图片纹理无差别；
 *   - DOM 侧仍用同一份数据产出内联 SVG（`iconSvg()`），两处永不走样。
 *
 * 生成时机：BootScene.create()，一次性完成。
 */

/** 生成失败时的记录，供验收查看（规格：图标缺失不可静默）。 */
export interface IconBakeReport {
  ok: boolean;
  baked: string[];
  failed: string[];
}

/**
 * 把全部图标烘焙为 Phaser 纹理。
 *
 * @param doc 提供 Canvas2D 上下文与 document（便于测试注入）
 */
export function bakeIconTextures(doc: Document, addCanvas: (key: string, canvas: HTMLCanvasElement) => void): IconBakeReport {
  const report: IconBakeReport = { ok: true, baked: [], failed: [] };
  // Path2D 是全局构造器；旧内核没有时整体降级（而不是逐个图标失败）
  if (typeof Path2D !== 'function') {
    return { ok: false, baked: [], failed: ['Path2D 不可用'] };
  }
  const size = 48;
  for (const [name, paths] of Object.entries(ICON_PATHS)) {
    try {
      const canvas = doc.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) { report.ok = false; report.failed.push(name); continue; }
      ctx.scale(size / 24, size / 24);   // 24 视框 → 目标像素
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      // 只烘焙一次。中灰管壁和白芯都能经 Phaser.setTint 染色，不叠加第二个精灵。
      const curves = paths.map(d => new Path2D(d));
      for (const { path, width, alpha, core } of ICON_LAYERS) {
        ctx.globalAlpha = alpha;
        const paint = core ? '#ffffff' : '#c4c4c4';
        if (width) {
          ctx.strokeStyle = paint;
          ctx.lineWidth = width;
          ctx.stroke(curves[path]);
        } else {
          ctx.fillStyle = paint;
          ctx.fill(curves[path]);
        }
      }
      addCanvas(iconTextureKey(name), canvas);
      report.baked.push(name);
    } catch {
      report.ok = false;
      report.failed.push(name);
    }
  }
  return report;
}

/** 图标纹理键。 */
export function iconTextureKey(name: string): string {
  return `icon:${name}`;
}

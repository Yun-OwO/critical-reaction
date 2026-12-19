import Phaser from 'phaser';
import { P } from '../../config/params';

/**
 * HUD 用的位图字体（`BitmapText` 字体）。
 *
 * ## 为什么需要它（2026-10-22 性能返修）
 *
 * `Phaser.GameObjects.Text` 每创建一个实例就用一张**独立的 canvas 纹理**，
 * 每次 `setText` 都要重画整块 canvas 并重新上传。对渲染管线来说更糟的是：
 * 一张独立纹理 = 一次批处理中断 —— UIScene 里 12 个 Text 就是 12 次断批。
 * 真机 CPU profile 里「文本重栅格化」单独占到主线程 2.1%，而可见对象单价约
 * 0.07–0.28ms/个，HUD 那一片文字本身就吃掉了几毫秒。
 *
 * `BitmapText` 的所有字形来自**同一张图集**，任意多行文字都共用一张纹理 ⇒
 * 不再逐字段断批。代价是字形必须预先烘焙：中文无法整表烘焙（本项目 UI 用到
 * 1388 个汉字，全烘出来是一张 777×777 的图），所以**只把纯数字/符号类读数**
 * 换成位图字体，含中文的文案继续用 Text（它们本来就被 `setTextSafe` + 10Hz
 * 节流挡着，且值很少变化）。
 *
 * ## 烘焙参数
 *
 * 烘焙字号 32px（HUD 实际显示 13–16px ⇒ 约 2 倍超采样，缩小时不会糊），
 * 每格一个整字框，`xAdvance` 取该字符的真实测量宽度 —— 这样数字与符号混排时
 * 的间距与改造前 `Text` 的排版一致。
 */

/** 字体缓存键（`scene.cache.bitmapFont` 与 `add.bitmapText` 都用它）。 */
export const HUD_FONT = 'hud-mono';

/** 图集纹理键。 */
const ATLAS_KEY = 'hud-font-atlas';

/** 烘焙字号。显示尺寸通过 `add.bitmapText(..., size)` 缩放。 */
const BAKE_SIZE = P.font.bakeSize;

/** 字框内边距（px，烘焙尺度），防止柔边被裁掉。 */
const PAD = P.font.pad;

/** 图集列数：字少时行数也少，宽度固定便于推理。 */
const COLS = P.font.cols;

/**
 * 需要烘焙的字符：ASCII 可见区 + HUD 用到的化学/读数符号。
 *
 * 这些符号在 monospace 里通常不存在，会落到系统的符号字体 —— 烘成位图正好，
 * 顺带消除了「不同设备符号字形不一致」的老问题。
 */
const EXTRA_CHARS = '◆◇◈▲△■□●○★☆✦✧°×±⁻↑↓→←·…';

function buildCharset(): string {
  let s = '';
  for (let c = 32; c <= 126; c += 1) s += String.fromCharCode(c);
  for (const ch of EXTRA_CHARS) if (!s.includes(ch)) s += ch;
  return s;
}

/**
 * 烘焙并注册位图字体。在 `BootScene.create()` 里调用一次。
 *
 * 幂等：字体已注册时直接返回（场景可能被重建）。
 */
export function bakeHudBitmapFont(scene: Phaser.Scene): void {
  // 裸场景兜底：单元测试会用最小替身直接调 UIScene.create()，那里没有 cache/textures。
  // 缺这些插件说明根本不在真实运行环境里，直接当「无需烘焙」返回，而不是抛异常。
  const fontCache = (scene.cache as { bitmapFont?: Phaser.Cache.BaseCache & { has(key: string): boolean; add(key: string, data: unknown): void } } | undefined)?.bitmapFont;
  if (!fontCache) return;
  if (fontCache.has(HUD_FONT)) return;

  const chars = buildCharset();
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) return;
  mctx.font = `bold ${BAKE_SIZE}px monospace`;
  mctx.textBaseline = 'alphabetic';

  // 量一遍：字框宽取最宽字符，高取 ascent+descent（全角汉字与符号都在同一格内）
  let maxW = 0;
  let ascent = BAKE_SIZE;
  let descent = Math.ceil(BAKE_SIZE * 0.3);
  for (const ch of chars) {
    const m = mctx.measureText(ch);
    if (m.width > maxW) maxW = m.width;
    const a = m.actualBoundingBoxAscent;
    const d = m.actualBoundingBoxDescent;
    if (typeof a === 'number' && a > ascent) ascent = a;
    if (typeof d === 'number' && d > descent) descent = d;
  }
  const cellW = Math.ceil(maxW) + PAD * 2;
  const cellH = Math.ceil(ascent + descent) + PAD * 2;
  const rows = Math.ceil(chars.length / COLS);
  const texW = cellW * COLS;
  const texH = cellH * rows;

  const canvas = document.createElement('canvas');
  canvas.width = texW;
  canvas.height = texH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, texW, texH);
  ctx.font = `bold ${BAKE_SIZE}px monospace`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  // 不描边：改造前的 HUD 数值文本也没有描边，这里保持一致（UI 基线冻结）。
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineWidth = 0;

  const canvasTexture = scene.textures.exists(ATLAS_KEY) ? null : scene.textures.createCanvas(ATLAS_KEY, texW, texH);
  if (!canvasTexture) return;
  // 直接画进 Phaser 管理的 canvas，省一次搬运（refresh() 才会把画布内容传到 GPU）
  const target = canvasTexture.getContext();
  const texture = canvasTexture;
  // 注意：Phaser 4.2.1 的 `BitmapFontCharacterData` 类型声明漏了 `xAdvance`
  // （运行时会读它，见 gameobjects/bitmaptext/static/BitmapText.js），
  // 所以这里用本地类型构造，最后再断言成引擎类型。
  type Glyph = Phaser.Types.GameObjects.BitmapText.BitmapFontCharacterData & { xAdvance: number };
  const glyphs: Record<number, Glyph> = {};
  const data = {
    font: 'monospace',
    size: BAKE_SIZE,
    lineHeight: cellH,
    retroFont: false,
    chars: glyphs
  } as unknown as Phaser.Types.GameObjects.BitmapText.BitmapFontData;

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const cx = (i % COLS) * cellW;
    const cy = Math.floor(i / COLS) * cellH;
    const gx = cx + PAD;
    const gy = cy + PAD;
    const gw = cellW - PAD * 2;
    const gh = cellH - PAD * 2;
    // 逐格裁剪：粗描边不会溢进相邻格（相邻格是别的字符）
    ctx.save();
    ctx.beginPath();
    ctx.rect(cx, cy, cellW, cellH);
    ctx.clip();
    // 上下翻转后再画：抵消纹理 V 轴翻转带来的字形镜像（详见 u0/v0 处注释）。
    ctx.translate(cx, cy + cellH);
    ctx.scale(1, -1);
    ctx.fillText(ch, PAD, ascent);
    ctx.restore();

    const code = ch.codePointAt(0) ?? 0;
    glyphs[code] = {
      x: gx,
      y: gy,
      width: gw,
      height: gh,
      centerX: Math.floor(gw / 2),
      centerY: Math.floor(gh / 2),
      xOffset: 0,
      yOffset: 0,
      xAdvance: Math.ceil(mctx.measureText(ch).width),
      data: {},
      kerning: {},
      // 这里的 `1 - y` 是**行定位**用的：Phaser 采集 canvas 纹理时会把 V 轴翻一次，
      // 所以 UV 必须按翻转后的坐标给，否则整行会错位（采样到另一行的字形）。
      // 翻转的副作用是「每个字形在格子里上下镜像」（9 看起来像 6、/ 看起来像 \），
      // 由烘焙时把字形上下翻一次来抵消 —— 见上面 fillText 处的 ctx.scale(1, -1)。
      u0: gx / texW,
      v0: 1 - (gy + gh) / texH,
      u1: (gx + gw) / texW,
      v1: 1 - gy / texH
    };
  }

  // 关键顺序：**先把字形画进离屏 canvas，再一次性搬进纹理**。
  // 原来这行 `drawImage` 写在后面那个 for 循环之前 —— 也就是把一张还没画字的
  // 空画布拷了过去，随后所有字形都画进了离屏 canvas，再没人搬。结果图集 100% 透明：
  // 字体对象、字形数据、advance 全都正确，只有像素是空的，
  // 于是 HUD 里的位图读数（价电子 / 样本 / 负载）既不报错也不显示。
  target.drawImage(canvas, 0, 0);
  canvasTexture.refresh();
  fontCache.add(HUD_FONT, { data, texture: ATLAS_KEY, frame: undefined });
}

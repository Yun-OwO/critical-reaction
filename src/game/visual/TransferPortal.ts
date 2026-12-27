import Phaser from 'phaser';
import { FIELD_TEXTURE_SCALE } from './fieldScale';
import { iconTextureKey } from './IconBaker';
import { FONT_STACK } from './fontStack';
import { STATION_TONES } from './Stations';
import type { StationPalette, StationSpec, StationView, StationShapeObject } from './Stations';
import { currentViewportMetrics, designPxForCssPx, isTouchDevice, minReadableCssPx } from '../ui/uiScale';
import { P } from '../../config/params';

/**
 * 通往下一房间的相位传送门（地图专属，不复用通用站点屋顶骨架）。
 *
 * 造型语言：切角门框立柱 + 斜撑肩梁 + 平直机械过梁（薄顶盖，不画大菱形「屋顶」）
 * + 八角相位环 + 门内扫描光栅 + 地面双轨导能门槛。
 * 玩法契约保持 `StationView`：obstacle 恒为 null（玩家可走进门区），
 * 交互仍由 GameScene 按 door.x/door.y 半径 180 触发；objects 全量交给 roomProps 清理。
 */

export interface PortalGeometry {
  baseCenterY: number;
  baseHalfW: number;
  baseHalfH: number;
  baseThick: number;
  span: number;
  postHalfW: number;
  postTopY: number;
  postBotY: number;
  archTopY: number;
  lintelThick: number;
  headerHalfW: number;
  throatTop: number;
  throatBottom: number;
  innerHalfW: number;
  groundY: number;
  crestY: number;
  crestHalfW: number;
  crestHalfH: number;
  iconY: number;
  labelY: number;
  apertureMidY: number;
}

export const PORTAL_STYLE = Object.freeze({
  body: Object.freeze({
    top: 0x1b3a52,
    left: 0x10283b,
    right: 0x071522,
    plinthTop: 0x142e42,
    plinthLeft: 0x0a1d2c,
    plinthRight: 0x05101a,
    dark: 0x020a12,
    edgeDark: 0x01060c,
    cold: 0xe6fbff,
  }),
  amber: 0xffb020,
  depthStep: 0.05,
});

type Pt = readonly [number, number];

export function planTransferPortal(x: number, y: number, width: number, height: number): PortalGeometry {
  const baseHalfW = width * 0.84;
  const baseHalfH = baseHalfW * 0.42;
  const baseCenterY = y + height * 0.06;
  const baseThick = Math.max(10, height * 0.05);
  const span = width * 0.47;
  const postHalfW = width * 0.105;
  const postBotY = baseCenterY - 2;
  const postTopY = y - height * 0.38;
  const lintelThick = Math.max(13, height * 0.062);
  const archTopY = postTopY - width * 0.15;
  const headerHalfW = span * 0.62;
  const throatTop = archTopY + lintelThick + 3;
  const throatBottom = postBotY - 1;
  const innerHalfW = span - postHalfW;
  const groundY = baseCenterY + baseHalfH * 0.58;
  const crestHalfW = width * 0.28;
  const crestHalfH = height * 0.105;
  const crestY = archTopY - crestHalfH * 0.72;
  return {
    baseCenterY, baseHalfW, baseHalfH, baseThick,
    span, postHalfW, postTopY, postBotY,
    archTopY, lintelThick, headerHalfW,
    throatTop, throatBottom, innerHalfW,
    groundY, crestY, crestHalfW, crestHalfH,
    iconY: crestY,
    labelY: crestY - crestHalfH - 12,
    apertureMidY: (throatTop + throatBottom) / 2,
  };
}

/** 门洞八边形开口：上方两角切 45°，与切角立柱/肩梁同一几何母题。 */
function aperturePoints(g: PortalGeometry, x: number, inset = 0): Pt[] {
  const hw = g.innerHalfW - inset;
  const top = g.throatTop + inset;
  const bot = g.throatBottom - inset * 0.4;
  const cut = Math.min(14, hw * 0.3);
  return [
    [x - hw + cut, top], [x + hw - cut, top],
    [x + hw, top + cut], [x + hw, bot],
    [x - hw, bot], [x - hw, top + cut],
  ];
}

function poly(g: Phaser.GameObjects.Graphics, pts: readonly Pt[], fill: number, alpha = 1): void {
  g.fillStyle(fill, alpha);
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i][0], pts[i][1]);
  g.closePath();
  g.fillPath();
}

function stroke(g: Phaser.GameObjects.Graphics, pts: readonly Pt[], color: number, width: number, alpha = 1, close = true): void {
  g.lineStyle(width, color, alpha);
  g.beginPath();
  g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) g.lineTo(pts[i][0], pts[i][1]);
  if (close) g.closePath();
  g.strokePath();
}

function mix(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const ar = (a >> 16) & 0xff, ag = (a >> 8) & 0xff, ab = a & 0xff;
  const br = (b >> 16) & 0xff, bg = (b >> 8) & 0xff, bb = b & 0xff;
  return (Math.round(ar + (br - ar) * k) << 16)
    | (Math.round(ag + (bg - ag) * k) << 8)
    | Math.round(ab + (bb - ab) * k);
}

/** 带浅厚度顶盖的机械立柱/横梁（顶盖偏移量小，绝不形成大菱形屋顶）。 */
function drawBeam(
  gfx: Phaser.GameObjects.Graphics,
  cx: number,
  topY: number,
  halfW: number,
  height: number,
  cols: { top: number; left: number; right: number },
  cutCorner: boolean,
): void {
  const dx = Math.max(5, halfW * 0.42);
  const dy = -Math.max(3, halfW * 0.24);
  const l = cx - halfW, r = cx + halfW;
  const cut = cutCorner ? Math.min(7, halfW * 0.45) : 0;
  const front: Pt[] = cut
    ? [[l, topY + height], [r, topY + height], [r, topY + cut], [r - cut, topY], [l + cut, topY], [l, topY + cut]]
    : [[l, topY + height], [r, topY + height], [r, topY], [l, topY]];
  // 右侧厚度面（背光）与浅顶盖（受光）
  poly(gfx, [
    [r, topY + cut], [r + dx, topY + cut + dy], [r + dx, topY + height + dy], [r, topY + height],
  ], cols.right, 0.98);
  poly(gfx, [
    [l + cut, topY], [r - cut, topY], [r - cut + dx, topY + dy], [l + cut + dx, topY + dy],
  ], cols.top, 0.96);
  poly(gfx, front, cols.left, 0.98);
  // 左下切角侧面补一条暗面，强调柱身切角
  if (cut) {
    poly(gfx, [[l, topY + cut], [l + cut, topY], [l + cut + 2.5, topY + 2], [l + 2.5, topY + cut + 3]], cols.top, 0.55);
  }
  stroke(gfx, [[l, topY + height], [l, topY + cut], [l + cut, topY], [r - cut, topY]], cols.top, 1.4, 0.9, false);
  gLowLine(gfx, l, topY + height, r, topY + height);
}

function gLowLine(g: Phaser.GameObjects.Graphics, x1: number, y1: number, x2: number, y2: number): void {
  g.lineStyle(2, PORTAL_STYLE.body.edgeDark, 0.88);
  g.lineBetween(x1, y1, x2, y2);
}

export interface PortalAnimation {
  breathe(target: Phaser.GameObjects.GameObject, o: Record<string, number>): unknown;
  interpolate(
    target: object | object[],
    tracks: Readonly<Record<string, readonly number[]>>,
    options?: { durationMs?: number; delayMs?: number; ease?: string },
  ): unknown;
}

export function createTransferPortal(
  scene: Phaser.Scene,
  spec: StationSpec,
  animate: PortalAnimation | null = null,
): StationView {
  const main = spec.color ?? STATION_TONES[spec.tone ?? 'cyan'].main;
  const css = `#${main.toString(16).padStart(6, '0').toUpperCase()}`;
  const tone: StationPalette = { main, light: mix(main, PORTAL_STYLE.body.cold, 0.62), css };
  const width = spec.width ?? P.world.gateW;
  const height = spec.height ?? P.world.gateH;
  const iconSize = spec.iconSize ?? 38;
  const { x, y } = spec;
  const geo = planTransferPortal(x, y, width, height);
  const B = PORTAL_STYLE.body;

  // 0) 接地影与门槛导能光池
  const shadowOuter = scene.add.ellipse(x, geo.groundY + 8, geo.baseHalfW * 2.2, geo.baseHalfH * 1.35, 0x01050a, 0.42)
    .setBlendMode(Phaser.BlendModes.MULTIPLY);
  const shadowInner = scene.add.ellipse(x, geo.groundY + 3, geo.baseHalfW * 1.55, geo.baseHalfH * 0.85, 0x01040a, 0.5)
    .setBlendMode(Phaser.BlendModes.MULTIPLY);
  const pad = scene.add.ellipse(x, geo.groundY + 2, geo.baseHalfW * 1.75, geo.baseHalfH * 1.05, tone.main, 0.1)
    .setBlendMode(Phaser.BlendModes.ADD);

  const gfx = scene.add.graphics();

  // 门洞柔光（ADD）置于实体框内侧，不洗白金属面。
  const glow = scene.add.ellipse(x, geo.apertureMidY, geo.innerHalfW * 1.5, (geo.throatBottom - geo.throatTop) * 0.86, tone.main, 0.13)
    .setBlendMode(Phaser.BlendModes.ADD);

  // 1) 能量光幕层（NORMAL 叠层硬边光带 + 扫描栅，画在 throat 之后、立柱不重叠处）
  const curtainGfx = scene.add.graphics().setBlendMode(Phaser.BlendModes.ADD);

  const paintPortal = (used: boolean): void => {
    gfx.clear();
    curtainGfx.clear();
    const rim = used ? 0x64748b : tone.main;
    const rimLight = used ? 0x94a3b8 : tone.light;
    const cols = used
      ? { top: 0x1b2430, left: 0x121a24, right: 0x0b1118 }
      : { top: B.top, left: B.left, right: B.right };
    const pcols = used
      ? { top: 0x1b2430, left: 0x121a24, right: 0x0b1118 }
      : { top: B.plinthTop, left: B.plinthLeft, right: B.plinthRight };

    // 地台：切角菱形重载基座（顶面 + 左右侧面）
    const bhw = geo.baseHalfW, bhh = geo.baseHalfH, by = geo.baseCenterY, bt = geo.baseThick;
    const topOuter: Pt[] = [
      [x - bhw, by], [x - bhw * 0.62, by - bhh], [x + bhw * 0.62, by - bhh],
      [x + bhw, by], [x + bhw * 0.62, by + bhh], [x - bhw * 0.62, by + bhh],
    ];
    // 左前侧面与右前侧面分色（左受光、右背光），交代切角基座厚度。
    poly(gfx, [[x - bhw, by], [x - bhw * 0.62, by + bhh], [x - bhw * 0.62, by + bhh + bt], [x - bhw, by + bt]], pcols.left, 0.98);
    poly(gfx, [
      [x - bhw * 0.62, by + bhh], [x + bhw * 0.62, by + bhh],
      [x + bhw * 0.62, by + bhh + bt], [x - bhw * 0.62, by + bhh + bt],
    ], mix(pcols.left, B.edgeDark, 0.28), 0.98);
    poly(gfx, [[x + bhw * 0.62, by + bhh], [x + bhw, by], [x + bhw, by + bt], [x + bhw * 0.62, by + bhh + bt]], pcols.right, 0.98);
    poly(gfx, topOuter, pcols.top, 0.97);
    stroke(gfx, topOuter, rim, 1.5, used ? 0.3 : 0.55);

    // 基座内嵌能量跑道：两条平行导能轨通向门洞（把「走进去」画在地面上）
    for (const sx of [-1, 1]) {
      const rx0 = x + sx * geo.innerHalfW * 0.56;
      const rx1 = x + sx * geo.innerHalfW * 0.34;
      stroke(gfx, [[rx0, by + bhh * 0.74], [rx1, by - bhh * 0.32]], rim, 2.6, used ? 0.2 : 0.72, false);
      stroke(gfx, [[rx0, by + bhh * 0.74], [rx1, by - bhh * 0.32]], rimLight, 1, used ? 0.2 : 0.75, false);
      // 外侧黄黑警示短斜纹（工业安全识别）
      for (let c = 0; c < 3; c += 1) {
        const ox = x + sx * (bhw * 0.72 + c * 6);
        gLowLine(gfx, ox, by - 4, ox + sx * 4, by + 4);
        gfx.lineStyle(1.6, used ? 0x475569 : PORTAL_STYLE.amber, 0.72);
        gfx.lineBetween(ox, by - 4, ox + sx * 4, by + 4);
      }
    }

    // 门洞深腔（八边形暗喉）
    const throat = aperturePoints(geo, x);
    poly(gfx, throat, B.dark, 0.98);
    // 内壁顶面暗檐：门洞「凹进去」的深度线
    const innerLip: Pt[] = [[x - geo.innerHalfW, geo.throatTop + 12], [x - geo.innerHalfW + 12, geo.throatTop], [x + geo.innerHalfW - 12, geo.throatTop]];
    stroke(gfx, innerLip, rimLight, 1.3, used ? 0.15 : 0.45, false);

    // 光幕（ADD）：窄束相位带 + 水平细栅格，全部限制在喉口内部
    const mouthW = geo.innerHalfW * 2 - 14;
    const mouthH = geo.throatBottom - geo.throatTop - 10;
    if (mouthH > 16 && mouthW > 20) {
      const left = x - mouthW / 2;
      curtainGfx.fillStyle(rim, used ? 0.03 : 0.1);
      curtainGfx.fillRect(left, geo.throatTop + 8, mouthW, mouthH);
      curtainGfx.fillStyle(rim, used ? 0.03 : 0.12);
      curtainGfx.fillRect(left + mouthW * 0.22, geo.throatTop + 8, mouthW * 0.56, mouthH);
      curtainGfx.fillStyle(rimLight, used ? 0.02 : 0.1);
      curtainGfx.fillRect(x - mouthW * 0.11, geo.throatTop + 8, mouthW * 0.22, mouthH);
      curtainGfx.lineStyle(1, rim, used ? 0.05 : 0.2);
      for (let sy = geo.throatTop + 18; sy < geo.throatBottom - 6; sy += 13) {
        curtainGfx.lineBetween(left + 3, sy, left + mouthW - 3, sy);
      }
    }

    // 斜撑肩梁（连接立柱顶与平直过梁，构成六/八边形工业门架轮廓）
    const chw = geo.headerHalfW + 5;
    for (const sx of [-1, 1]) {
      const outerX = x + sx * (geo.span + geo.postHalfW * 0.92);
      const innerX = x + sx * chw;
      const shoulder: Pt[] = [
        [innerX, geo.archTopY + geo.lintelThick * 0.85],
        [innerX, geo.archTopY + 1],
        [outerX, geo.postTopY - 2],
        [outerX, geo.postTopY + 16],
      ];
      poly(gfx, shoulder, cols.left, 0.99);
      const sideEdge: Pt[] = [[outerX, geo.postTopY - 2], [outerX + sx * 5, geo.postTopY - 6], [outerX + sx * 5, geo.postTopY + 12], [outerX, geo.postTopY + 16]];
      poly(gfx, sideEdge, cols.right, 0.98);
      stroke(gfx, [[innerX, geo.archTopY + 1], [outerX, geo.postTopY - 2]], rimLight, 1.6, used ? 0.2 : 0.72, false);
    }

    // 两侧切角门柱
    for (const sx of [-1, 1]) {
      const px = x + sx * geo.span;
      drawBeam(gfx, px, geo.postTopY, geo.postHalfW, geo.postBotY - geo.postTopY, cols, true);
      // 门柱内缘能量轨：靠门洞一侧竖直亮轨 + 中段机械箍
      const innerX = px - sx * geo.postHalfW * 0.48;
      gfx.lineStyle(3, B.edgeDark, 0.7);
      gfx.lineBetween(innerX, geo.postTopY + 14, innerX, geo.postBotY - 6);
      gfx.lineStyle(1.8, rim, used ? 0.2 : 0.88);
      gfx.lineBetween(innerX, geo.postTopY + 14, innerX, geo.postBotY - 6);
      for (const frac of [0.32, 0.62]) {
        const ry = geo.postTopY + (geo.postBotY - geo.postTopY) * frac;
        gfx.lineStyle(1.2, rimLight, used ? 0.12 : 0.32);
        gfx.lineBetween(px - geo.postHalfW + 2, ry, px + geo.postHalfW - 2, ry);
      }
    }

    // 平直机械过梁（薄顶盖、无屋顶）+ 正面导光槽
    drawBeam(gfx, x, geo.archTopY, geo.headerHalfW + 8, geo.lintelThick, cols, true);
    const slotW = geo.headerHalfW * 1.3;
    gfx.fillStyle(rim, used ? 0.18 : 0.78);
    gfx.fillRect(x - slotW / 2, geo.archTopY + geo.lintelThick * 0.42, slotW, 2.4);

    // 门洞八边形发光框线（喉口轮廓）
    stroke(gfx, aperturePoints(geo, x, 1.5), rim, 2.2, used ? 0.22 : 0.78);
    stroke(gfx, aperturePoints(geo, x, 4.5), rimLight, 1, used ? 0.12 : 0.48);

    // 顶部八角徽章底座（挂在过梁正中，承载房型识别图标）
    const cw = geo.crestHalfW, chh = geo.crestHalfH, cy = geo.crestY;
    const badge: Pt[] = [
      [x - cw * 0.62, cy - chh], [x + cw * 0.62, cy - chh],
      [x + cw, cy - chh * 0.35], [x + cw, cy + chh * 0.45],
      [x + cw * 0.55, cy + chh], [x - cw * 0.55, cy + chh],
      [x - cw, cy + chh * 0.45], [x - cw, cy - chh * 0.35],
    ];
    poly(gfx, badge, B.dark, 0.98);
    poly(gfx, [
      [x - cw * 0.62, cy - chh], [x + cw * 0.62, cy - chh], [x + cw, cy - chh * 0.35],
      [x + cw * 0.74, cy - chh * 0.24], [x + cw * 0.48, cy - chh * 0.72], [x - cw * 0.48, cy - chh * 0.72],
      [x - cw * 0.74, cy - chh * 0.24], [x - cw, cy - chh * 0.35],
    ], cols.top, 0.92);
    stroke(gfx, badge, rim, 2, used ? 0.3 : 0.85);
    stroke(gfx, [[x - cw * 0.62, cy - chh], [x + cw * 0.62, cy - chh], [x + cw, cy - chh * 0.35]], rimLight, 1.4, used ? 0.2 : 0.85, false);
  };
  paintPortal(false);

  // 相位核心环：以自身中心为原点绘制八角环 + 内菱形，供 Catmull 平滑旋转。
  const phaseRing = scene.add.graphics().setBlendMode(Phaser.BlendModes.ADD);
  const ringR = Math.min(geo.innerHalfW * 0.62, 28);
  const oct: Pt[] = [];
  for (let i = 0; i < 8; i += 1) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    oct.push([Math.cos(a) * ringR, Math.sin(a) * ringR * 1.22]);
  }
  stroke(phaseRing, oct, tone.main, 2.4, 0.88);
  stroke(phaseRing, [[0, -ringR * 0.5], [ringR * 0.42, 0], [0, ringR * 0.5], [-ringR * 0.42, 0]], tone.light, 1.5, 0.78);
  for (const [px, py] of [oct[0], oct[2], oct[4], oct[6]]) {
    phaseRing.fillStyle(tone.light, 0.92);
    phaseRing.fillRect(px - 1.8, py - 1.8, 3.6, 3.6);
  }
  phaseRing.setPosition(x, geo.apertureMidY + 2);

  // 扫描光栅：相对 y=0 绘制，由 tween 的 y 轨道驱动上下扫描。
  const scanGfx = scene.add.graphics().setBlendMode(Phaser.BlendModes.ADD);
  const scanHalf = geo.innerHalfW * 0.78;
  scanGfx.lineStyle(3, tone.light, 0.88);
  scanGfx.beginPath();
  scanGfx.moveTo(-scanHalf, 4);
  scanGfx.lineTo(-scanHalf * 0.45, -2);
  scanGfx.lineTo(scanHalf * 0.45, -2);
  scanGfx.lineTo(scanHalf, 4);
  scanGfx.strokePath();
  scanGfx.lineStyle(1.4, tone.main, 0.7);
  scanGfx.lineBetween(-scanHalf * 0.8, 9, scanHalf * 0.8, 9);
  scanGfx.setPosition(x, geo.throatTop + 10);

  // 状态灯与指示灯
  const lampX = x + geo.headerHalfW * 0.86;
  const lampY = geo.archTopY + geo.lintelThick * 0.5;
  const lampGlow = scene.add.circle(lampX, lampY, 10, tone.light, 0.16)
    .setBlendMode(Phaser.BlendModes.ADD);
  const lamp = scene.add.rectangle(lampX, lampY, 5, 5, tone.light, 0.95).setAngle(45);

  // 图标：徽章中心，房型动画纹理直出（不染色、不 ADD）。
  const icon: Phaser.GameObjects.GameObject = spec.customIcon
    ? spec.customIcon(scene, x, geo.iconY, iconSize * FIELD_TEXTURE_SCALE, tone.main)
    : scene.add.image(x, geo.iconY, iconTextureKey(spec.icon ?? 'core'))
      .setTint(tone.main)
      .setDisplaySize(iconSize * FIELD_TEXTURE_SCALE, iconSize * FIELD_TEXTURE_SCALE);
  const iconBaseScale = 'scaleX' in icon ? Number((icon as Phaser.GameObjects.Image).scaleX) : FIELD_TEXTURE_SCALE;

  // 四角刻度括号（交互语义）
  const tickGfx = scene.add.graphics();
  const drawTicks = (used: boolean): void => {
    tickGfx.clear();
    if (spec.ticks === false) return;
    const halfW = geo.baseHalfW + 12;
    const topY = geo.crestY - geo.crestHalfH - 8;
    const botY = geo.groundY + geo.baseHalfH * 0.72 + 8;
    const len = 11;
    tickGfx.lineStyle(2, used ? 0x475569 : tone.light, 0.62);
    for (const sx of [-1, 1]) {
      for (const sy of [0, 1]) {
        const cx = x + sx * halfW;
        const cy = sy === 0 ? topY : botY;
        tickGfx.lineBetween(cx, cy, cx - sx * len, cy);
        tickGfx.lineBetween(cx, cy, cx, cy + (sy === 0 ? len : -len));
      }
    }
  };
  drawTicks(false);

  // 名称标签：只在 setNear 时显示，字号遵循屏幕 CSS px 契约。
  const metrics = currentViewportMetrics(scene.scale.width, scene.scale.height, isTouchDevice());
  const readableCss = metrics.touch ? minReadableCssPx(metrics) : 0;
  const targetCss = spec.labelSize ?? Math.max(13, readableCss);
  const zoom = scene.cameras.main?.zoom ?? 1;
  const labelPx = Math.round(designPxForCssPx(metrics, targetCss, zoom));
  const label = scene.add.text(x, geo.labelY, spec.title, {
    color: tone.css,
    fontFamily: FONT_STACK,
    fontSize: `${labelPx}px`,
    fontStyle: 'bold',
    letterSpacing: Math.max(1, Math.round(labelPx * 0.1)),
    align: 'center',
  }).setOrigin(0.5, 1).setAlpha(0);
  label.setShadow(0, Math.max(1, Math.round(designPxForCssPx(metrics, 1, zoom))), '#03080e', Math.max(2, Math.round(designPxForCssPx(metrics, 2.5, zoom))), true, true);

  const view: StationShapeObject = scene.add.rectangle(x, (geo.crestY + geo.groundY) / 2, width * 1.15, height * 1.05, tone.main, 0)
    .setAlpha(0);

  type DepthPart = Phaser.GameObjects.GameObject & { setDepth(depth: number): unknown };
  const parts: DepthPart[] = [
    shadowOuter, shadowInner, pad, gfx, curtainGfx, glow, phaseRing, scanGfx,
    view, icon as DepthPart, lampGlow, lamp, tickGfx, label,
  ];
  const DEPTH_BEHIND = P.world.stationDepthBehind;
  const DEPTH_FRONT = P.world.stationDepthFront;
  let bandFront: boolean | null = null;
  const applyBand = (front: boolean): void => {
    if (spec.depthBase !== undefined) {
      const b = spec.depthBase;
      const n = parts.length;
      for (let i = 0; i < n; i += 1) parts[i].setDepth(b - (n - 1 - i) * PORTAL_STYLE.depthStep);
      return;
    }
    if (bandFront === front) return;
    bandFront = front;
    const base = front ? DEPTH_FRONT : DEPTH_BEHIND;
    for (let i = 0; i < parts.length; i += 1) parts[i].setDepth(base + i * PORTAL_STYLE.depthStep);
  };
  applyBand(false);

  if (animate) {
    animate.interpolate(icon as unknown as object, {
      x: [x, x + 1.2, x, x - 1.2, x],
      y: [geo.iconY, geo.iconY - 2.2, geo.iconY, geo.iconY + 1.2, geo.iconY],
      angle: [0, 1.6, 0, -1.2, 0],
    }, { durationMs: 2100 });
    animate.interpolate(scanGfx, {
      y: [geo.throatTop + 12, (geo.throatTop + geo.throatBottom) / 2, geo.throatBottom - 10, (geo.throatTop + geo.throatBottom) / 2, geo.throatTop + 12],
      alpha: [0.3, 0.95, 0.38, 0.88, 0.3],
    }, { durationMs: 1850 });
    // 八角环 45° 对称：转到 180° 后回到 0° 几何完全重合，循环无跳帧。
    animate.interpolate(phaseRing, {
      angle: [0, 45, 90, 135, 180],
      alpha: [0.62, 0.95, 0.7, 0.95, 0.62],
    }, { durationMs: 6200, ease: 'Linear' });
    animate.breathe(pad, { alphaFrom: 0.06, alphaTo: 0.17, durationMs: 1600 });
    animate.breathe(lampGlow, { alphaFrom: 0.1, alphaTo: 0.28, durationMs: 900 });
  }

  const bounds = {
    left: x - geo.baseHalfW,
    right: x + geo.baseHalfW,
    top: geo.labelY + 10,
    bottom: geo.groundY + geo.baseHalfH * 0.7,
  };
  let ghosted = false;
  let used = false;
  let nearPlayer = false;
  const paintLabel = (): void => {
    label.setAlpha(nearPlayer ? (used ? 0.6 : 1) : 0);
  };

  return {
    x,
    y,
    sortY: geo.groundY,
    view,
    label,
    icon,
    // 传送门必须能走进去：永不注册阻挡体。
    obstacle: null,
    bounds,
    setDepthBand(front: boolean) {
      applyBand(front);
    },
    setGhosted(on: boolean) {
      if (ghosted === on) return;
      ghosted = on;
      const a = on ? 0.52 : 1;
      gfx.setAlpha(a);
      curtainGfx.setAlpha(a);
      phaseRing.setAlpha(a);
      scanGfx.setAlpha(a);
      glow.setAlpha(a);
      (icon as Phaser.GameObjects.Image & { setAlpha?: (v: number) => unknown }).setAlpha?.(on ? 0.55 : 1);
      lampGlow.setAlpha(a);
      lamp.setAlpha(a);
    },
    objects: [
      shadowOuter, shadowInner, pad, gfx, curtainGfx, glow, phaseRing, scanGfx,
      view, icon, lampGlow, lamp, tickGfx, label,
    ],
    setUsed(next: boolean) {
      used = next;
      paintPortal(used);
      drawTicks(used);
      if ('setTint' in icon) (icon as Phaser.GameObjects.Image).setTint(used ? 0x64748b : tone.main);
      (icon as Phaser.GameObjects.Image & { setAlpha?: (a: number) => unknown }).setAlpha?.(used ? 0.4 : 1);
      phaseRing.setVisible(!used);
      scanGfx.setVisible(!used);
      glow.setFillStyle(used ? 0x475569 : tone.main, used ? 0.02 : 0.13);
      lamp.setFillStyle(used ? 0x475569 : tone.light, used ? 0.5 : 0.95);
      lampGlow.setFillStyle(used ? 0x475569 : tone.light, used ? 0.03 : 0.16);
      pad.setAlpha(used ? 0.03 : 0.1);
      paintLabel();
    },
    setNear(near: boolean) {
      nearPlayer = near;
      paintLabel();
      if (used) return;
      tickGfx.setAlpha(near ? 1 : 0.62);
      glow.setFillStyle(tone.main, near ? 0.2 : 0.12);
      if ('setScale' in icon) {
        const img = icon as Phaser.GameObjects.Image;
        img.setScale(iconBaseScale * (near ? 1.05 : 1));
      }
    },
  };
}

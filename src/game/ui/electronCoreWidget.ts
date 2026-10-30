/**
 * 电子轨道生命核心（设计文档 §14.3）
 *
 * 把「电子即生命」这一核心支柱变成一眼可读的 HUD：
 *   - 中心原子核：当前染料/模式色，中心大号数字 = 价电子数
 *   - 价电子轨道：2.5D 椭圆轨道上排布价电子；存活为发光实心，失去为空心剪影
 *   - 护盾环：外层金色弧，按护盾值比例绘制
 *   - 自由电子：内层青色卫星点
 *
 * ## 为什么只用两个 Graphics（2026-10-31 用户反馈「每帧更新，开销大可以移除或换形式」）
 *
 * 真机实测（Adreno 650 / 1920×864 / 20 敌负载，包装 `UIScene.sys.render` 计提交耗时）：
 * 整个 UIScene 的 render 是 **1.45ms/帧**，把这个控件藏掉后降到 **0.35ms/帧**
 * ⇒ 它一个人吃掉 **约 1.1ms/帧**，占 120fps 预算（8.33ms）的 13%，是 HUD 里最贵的一项。
 * 原因是它由 **12 个显示对象**组成（4 层辉光环 + 轨道环 + 原子核 + 高光 + 电子点 + 护盾弧 + 3 个 Text），
 * 而 Phaser 对**每个对象**都要一次批处理提交（实测 ~0.07–0.28ms/对象）。
 *
 * 改造后：
 *   - `staticGfx`：辉光环 / 轨道环 / 原子核 / 高光 —— 形状与位置恒定，**只在颜色变化时重画**
 *     （与护盾弧同一个思路：颜色不变就别碰顶点缓冲）。
 *   - `dynGfx`：护盾弧 + 价电子点 + 自由电子点 —— 每帧重画，但只有几个小圆。
 *   - 保留 3 个 Text（数字/分母/标签），它们的 `setText` / `setColor` 都已加「值没变就别碰」的守卫。
 * 显示对象 12 → 5，每帧顶点重建从 12 个对象降到 1 个小 Graphics。
 *
 * 几何计算全部抽为纯函数（`electronCoreGeometry.ts`），便于单测；本文件只负责绘制。
 */

import Phaser from 'phaser';
import { getVisualProfile } from '../visual/quality';
import {
  ORBIT_TILT,
  shieldArcRatio,
  valenceElectronPositions,
  freeElectronPositions
} from './electronCoreGeometry';
import type { ElectronDot } from './electronCoreGeometry';

export type { ElectronDot };
export {
  ORBIT_TILT,
  MAX_VALENCE_DOTS,
  MAX_FREE_DOTS,
  SHIELD_FULL,
  valenceElectronPositions,
  freeElectronPositions,
  shieldArcRatio
} from './electronCoreGeometry';

export interface ElectronCoreState {
  valence: number;
  maxValence: number;
  shieldHp: number;
  freeElectrons: number;
  /** 原子核颜色（染料/模式色） */
  coreColor: number;
  /** 轨道环颜色 */
  ringColor: number;
  /** 过载：温度超限（BALANCE.overload.tempThreshold），卫星点转红急促闪烁 */
  overload?: boolean;
}

export class ElectronCoreWidget {
  private readonly cx: number;
  private readonly cy: number;
  private readonly r: number;
  private readonly glowLayers: number;

  /** 静态层：辉光环 + 轨道环 + 原子核 + 高光（只在颜色变化时重画）。 */
  private readonly staticGfx: Phaser.GameObjects.Graphics;
  /** 动态层：护盾弧 + 价电子 + 自由电子（每帧重画）。 */
  private readonly dynGfx: Phaser.GameObjects.Graphics;

  private readonly countText: Phaser.GameObjects.Text;
  private readonly maxText: Phaser.GameObjects.Text;
  private readonly freeLabel: Phaser.GameObjects.Text;

  private phase = 0;
  private freePhase = 0;
  /** 静态层上次重画时用的颜色（-1 = 还没画过）。 */
  private staticRingColor = -1;
  private staticCoreColor = -1;

  public constructor(scene: Phaser.Scene, cx: number, cy: number, radius: number) {
    this.cx = cx;
    this.cy = cy;
    this.r = radius;
    this.glowLayers = Math.max(1, getVisualProfile().glowLayers);
    const depth = 12;

    // 静态层压在 HUD 常规元素（depth 12）之下：辉光本来就该在底。
    this.staticGfx = scene.add.graphics().setDepth(depth - 1);
    // 动态层压在 HUD 元素之上：电子与护盾弧是读数，不能被别的装饰盖住。
    this.dynGfx = scene.add.graphics().setDepth(depth + 1);

    // 勾线语言（2026-10-25 用户指令）：深底 + 亮描边 + 中心亮点。
    this.countText = scene.add.text(cx, cy, '', {
      color: '#FFFFFF', fontFamily: 'monospace', fontSize: `${Math.round(radius * 0.62)}px`, fontStyle: 'bold'
    }).setOrigin(0.5).setDepth(depth + 4);
    this.maxText = scene.add.text(cx + radius * 0.52, cy + radius * 0.42, '', {
      color: '#9FD8E8', fontFamily: 'monospace', fontSize: `${Math.round(radius * 0.3)}px`
    }).setOrigin(0.5).setDepth(depth + 4);
    this.freeLabel = scene.add.text(cx, cy + radius * ORBIT_TILT + radius * 0.55, '自由电子', {
      color: '#67E8F9', fontFamily: 'monospace', fontSize: `${Math.round(radius * 0.26)}px`
    }).setOrigin(0.5, 0).setDepth(depth + 4).setAlpha(0.75);
  }

  /** 每帧更新：orbit 缓慢自转（dt 秒），电子位置由纯函数推导。 */
  public refresh(state: ElectronCoreState, dt: number): void {
    this.phase += dt * 0.55;
    this.freePhase -= dt * 1.1;

    this.paintStatic(state);
    this.paintDynamic(state);

    // 原子核与数字（Text.setText 会重光栅化，值没变就别碰）
    const countLabel = String(Math.max(0, Math.round(state.valence)));
    if (this.countText.text !== countLabel) this.countText.setText(countLabel);
    const label = `${Math.max(0, Math.round(state.maxValence))}`;
    if (this.maxText.text !== `/${label}`) this.maxText.setText(`/${label}`);
    // setColor 与 setText 一样会触发整块 canvas 重光栅化 + 纹理上传
    // （真机实测：无守卫时这两个 Text 每帧重渲染，6s 761 次，是大厅 p99 尖峰的直接来源）。
    const ringCss = `#${state.ringColor.toString(16).padStart(6, '0')}`;
    if (this.maxText.style.color !== ringCss) this.maxText.setColor(ringCss);
    if (this.freeLabel.style.color !== ringCss) this.freeLabel.setColor(ringCss);
  }

  /** 静态层：形状恒定，只有颜色会随染料/模式变 —— 颜色没变就跳过整块顶点重建。 */
  private paintStatic(state: ElectronCoreState): void {
    if (state.ringColor === this.staticRingColor && state.coreColor === this.staticCoreColor) return;
    this.staticRingColor = state.ringColor;
    this.staticCoreColor = state.coreColor;

    const g = this.staticGfx;
    g.clear();
    const { cx, cy, r } = this;

    // 外层多层辉光环（层数由视觉质量档决定：低 1 / 中 3 / 高 4），纵向压扁成 2.5D 椭圆
    for (let i = this.glowLayers - 1; i >= 0; i -= 1) {
      const spread = r + (i + 1) * 3.2;
      g.lineStyle(2.4, state.ringColor, 0.16 - i * 0.03);
      g.strokeEllipse(cx, cy, spread * 2, spread * 2 * ORBIT_TILT);
    }

    // 价电子轨道（细实线椭圆）
    g.lineStyle(1.2, 0x9fd8e8, 0.45);
    g.strokeEllipse(cx, cy, r * 2, r * 2 * ORBIT_TILT);

    // 原子核：深底 + 亮描边 + 中心小亮点
    g.fillStyle(0x0b1e2d, 0.85);
    g.fillCircle(cx, cy, r * 0.42);
    g.lineStyle(2.5, state.coreColor, 1);
    g.strokeCircle(cx, cy, r * 0.42);
    g.fillStyle(state.coreColor, 0.9);
    g.fillCircle(cx, cy, r * 0.16);
  }

  /** 动态层：护盾弧 + 电子点，每帧重画（只有几个小圆，代价远低于十几个独立对象）。 */
  private paintDynamic(state: ElectronCoreState): void {
    const g = this.dynGfx;
    g.clear();
    const { cx, cy, r } = this;

    // 护盾弧（金色，按护盾值比例）
    const ratio = shieldArcRatio(state.shieldHp);
    if (ratio > 0) {
      g.lineStyle(3, 0xfde047, 0.9);
      g.beginPath();
      g.arc(cx, cy, r + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio, false);
      g.strokePath();
    }

    // 价电子
    const dots = valenceElectronPositions(state.valence, state.maxValence, r, this.phase);
    const dotR = Math.max(2.6, r * 0.13);
    for (const dot of dots) {
      const px = cx + dot.x;
      const py = cy + dot.y;
      if (dot.active) {
        // 勾线语言：白芯 + 态色描边（原背后的 ADD 软光斑随勾线化退役）
        g.fillStyle(0xffffff, 1);
        g.fillCircle(px, py, dotR);
        g.lineStyle(1.6, state.ringColor, 1);
        g.strokeCircle(px, py, dotR);
      } else {
        // 失去的价电子：空心剪影，让"缺了几颗"一眼可见
        const shrunk = dotR * 0.82;
        g.fillStyle(0x0b1e2d, 0.85);
        g.fillCircle(px, py, shrunk);
        g.lineStyle(1.2, state.ringColor, 0.28);
        g.strokeCircle(px, py, shrunk);
      }
    }

    // 自由电子卫星（内层青色，反向自转）
    const freeDots = freeElectronPositions(state.freeElectrons, r * 0.62, this.freePhase);
    const freeR = Math.max(2.2, r * 0.1);
    // 过载：卫星转红急促闪烁（"温度正在烧你"必须一眼可见）
    const overFlash = state.overload ? 0.5 + 0.5 * Math.sin(this.phase * 9) : 0;
    for (const dot of freeDots) {
      const px = cx + dot.x;
      const py = cy + dot.y;
      g.fillStyle(state.overload ? 0xff5c7a : 0x67e8f9, 1);
      g.fillCircle(px, py, freeR);
      g.lineStyle(1.4, state.overload ? 0xffd7de : 0xe0f2fe, state.overload ? overFlash : 1);
      g.strokeCircle(px, py, freeR);
    }
  }
}

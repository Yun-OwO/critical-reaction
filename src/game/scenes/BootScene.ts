import Phaser from 'phaser';
import { loadGameAssets } from '../utils/AssetLoader';
import { loadProfileFromStorage } from '../state/ProfileState';
import { loadBundledFonts, type FontLoadReport } from '../visual/FontLoader';
import { bakeIconTextures, type IconBakeReport } from '../visual/IconBaker';
import { ensureFallbackTextures, TERRAIN_TEXTURE_KEYS } from '../utils/TextureGuard';

/**
 * 加载泵兜底（v0.2.3.1）：Loader 的推进完全依赖 SceneEvents.UPDATE（由 RAF 驱动）。
 * 若页面被系统节流（隐藏 iframe / 后台标签 / 部分移动端省电模式），RAF 停摆 →
 * 队列卡在 POPULATED → complete 永不触发 → 黑屏。
 * 三重保险：
 *  1. window 定时器每 300ms 手动泵一次 Loader.update（幂等，RAF 正常时无副作用）；
 *  2. 12 秒强制收尾：调引擎内建 loadComplete() 清队列放行；
 *  3. 'loaderror' 事件也计入完成，单个资源 404 不再阻塞整体。
 * 遵循「游戏永不阻塞于资源」原则：缺失纹理走降级渲染（见 TextureGuard）。
 */
const LOAD_TIMEOUT_SEC = 12;

export class BootScene extends Phaser.Scene {
  private settled = false;
  /** 内置字体加载结果，供验收/开发浮层查看（规格要求中文加载失败即为验收失败）。 */
  public fontLoadReport: FontLoadReport | null = null;
  /** 图标烘焙结果，供验收查看。 */
  public iconBakeReport: IconBakeReport | null = null;

  public constructor() {
    super('BootScene');
  }

  public preload(): void {
    // 等待 HTML 开始界面触发加载
    this.load.on('progress', (value: number) => {
      const pct = Math.round(value * 100);
      try { (window as unknown as { updateLoadProgress?: (pct: number, label: string) => void }).updateLoadProgress?.(pct, `正在加载资源 ${pct}%`); } catch { /* noop */ }
    });
    this.load.on('complete', () => this.settle());
    this.load.on('loaderror', (file: unknown) => {
      console.warn('[BootScene] 资源加载失败，跳过:', (file as { key?: string }).key);
    });
    // 加载泵兜底：window 定时器不受 RAF 节流影响
    const pump = window.setInterval(() => {
      try { (this.load as unknown as { update?: () => void }).update?.(); } catch { /* noop */ }
    }, 300);
    window.setTimeout(() => {
      window.clearInterval(pump);
      this.settle(true);
    }, LOAD_TIMEOUT_SEC * 1000);
    loadGameAssets(this);
  }

  /** 统一收口：complete 与超时都走这里，保证 finishLoad 只调一次。 */
  private settle(timedOut = false): void {
    if (this.settled) return;
    this.settled = true;
    if (timedOut) {
      try {
        (this.load as unknown as { loadComplete?: () => void }).loadComplete?.();
        console.warn('[BootScene] 资源加载超时，已跳过未完成项进入游戏');
      } catch { /* noop */ }
    }
    try { (window as unknown as { finishLoad?: () => void }).finishLoad?.(); } catch { /* noop */ }
  }

  public create(): void {
    const g = this.add.graphics({ x: 0, y: 0 });
    g.fillStyle(0xffffff, 1);
    g.fillCircle(1, 1, 1);
    g.generateTexture('fog-p', 2, 2);
    g.destroy();
    this.createFxTextures();
    // 降级渲染兜底：任何一张地物/角色纹理没加载成功时，用 canvas 生成同尺寸的
    // 描边占位块顶替。缺了纹理至少还是「一块该在位置上的几何体」，
    // 而不是 Phaser 那张绿/洋红棋盘格（在暗背景下特别扎眼，且尺寸也未对齐）。
    ensureFallbackTextures(this, TERRAIN_TEXTURE_KEYS);

    // 内置几何图标纹理（R21：关键图标不许用 Emoji/字符）。
    // 用 Path2D + Canvas 烘焙，不走资源加载器 —— 实测 Phaser 的 SVG loader
    // 在本项目环境下对全部图标静默失败（详见 IconBaker.ts 顶部说明）。
    this.iconBakeReport = bakeIconTextures(document, (key, canvas) => {
      this.textures.addCanvas(key, canvas);
    });
    if (!this.iconBakeReport.ok) {
      console.warn('[icon] 烘焙失败：', this.iconBakeReport.failed);
    }

    // 字体必须**先加载完再建文本**（规格 G2 MUST）：
    // Phaser 用回退字体量好文本宽度后再换字体，不会重新排版，
    // 于是字距/换行全部错位——表现为「进大厅后文字挤成一团」。
    // 加载失败不阻断游戏（宁可回退系统字体也不能卡在启动画面），
    // 但会记录下来供验收查看——规格把中文加载失败列为验收失败项。
    const fontsReady = loadBundledFonts().then((report) => {
      if (!report.ok) {
        console.warn('[font] 部分内置字体加载失败：', report.failed);
      }
      this.fontLoadReport = report;
    }).catch(() => {
      /* 已在 loadBundledFonts 内部兜底，这里只是不让异常冒泡卡住启动 */
    });

    // 等 overlay 淡出、字体和档案都就绪。旧实现只比较源码先后顺序，
    // 实际没有等待字体 Promise，慢加载时大厅会用回退字体测量文本。
    this.time.delayedCall(800, () => {
      void Promise.all([fontsReady, loadProfileFromStorage().catch(() => {})]).then(() => {
        if (this.sys.isActive()) this.scene.start('LobbyScene');
      });
    });
  }

  /**
   * 粒子纹理：全部用 canvas 渐变烘焙柔边，尺寸刻意做小（10~48px）。
   * 相比硬色块几何体，柔边在 ADD 混合下叠加不会出现方块接缝，
   * 小尺寸则保证高密度爆发时单颗粒子不糊成一片。
   * 纯白烘焙 —— 颜色由 FxPool 按调用 setTint，一套纹理覆盖全部配色。
   */
  private createFxTextures(): void {
    const bake = (key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): void => {
      if (this.textures.exists(key)) return;
      const tex = this.textures.createCanvas(key, w, h);
      if (!tex) return;
      const ctx = tex.getContext();
      ctx.clearRect(0, 0, w, h);
      draw(ctx);
      tex.refresh();
    };

    // 主力形状：核心亮、外围三段渐隐的软光点
    bake('fx-spark', 12, 12, (ctx) => {
      const grd = ctx.createRadialGradient(6, 6, 0, 6, 6, 6);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.3, 'rgba(255,255,255,0.9)');
      grd.addColorStop(0.62, 'rgba(255,255,255,0.32)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, 12, 12);
    });

    // 更宽更淡的辉光：用于枪口、命中光晕等"照亮周围"的效果
    bake('fx-glow', 24, 24, (ctx) => {
      const grd = ctx.createRadialGradient(12, 12, 0, 12, 12, 12);
      grd.addColorStop(0, 'rgba(255,255,255,0.85)');
      grd.addColorStop(0.45, 'rgba(255,255,255,0.3)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, 24, 24);
    });

    // 冲击环：细描边圆，放大淡出即成冲击波
    bake('fx-ring', 48, 48, (ctx) => {
      ctx.filter = 'blur(0.6px)';
      ctx.strokeStyle = 'rgba(255,255,255,1)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(24, 24, 21, 0, Math.PI * 2);
      ctx.stroke();
      ctx.filter = 'none';
    });

    // 碎屑：带软边的小菱形，配合自旋读作"碎片飞溅"
    bake('fx-shard', 10, 10, (ctx) => {
      ctx.filter = 'blur(0.5px)';
      ctx.fillStyle = 'rgba(255,255,255,1)';
      ctx.beginPath();
      ctx.moveTo(5, 0.6);
      ctx.lineTo(9.4, 5);
      ctx.lineTo(5, 9.4);
      ctx.lineTo(0.6, 5);
      ctx.closePath();
      ctx.fill();
      ctx.filter = 'none';
    });
  }
}

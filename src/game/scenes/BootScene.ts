import Phaser from 'phaser';
import { gpuPrewarm } from '../visual/GpuPrewarm';
import { lobbyPrewarm } from '../visual/LobbyPrewarm';
import { bakeWorldAtlas, ENEMY_ATLAS_KEYS } from '../fx/WorldLayer';
import { loadGameAssets } from '../utils/AssetLoader';
import { acknowledgeNoSave, loadProfileFromStorage } from '../state/ProfileState';
import { saveWarning } from '../../ui/SaveWarning';
import { bakeIconTextures, type IconBakeReport } from '../visual/IconBaker';
import { ensureFallbackTextures, TERRAIN_TEXTURE_KEYS } from '../utils/TextureGuard';
import { bakeHudBitmapFont } from '../visual/bitmapFont';
import { P } from '../../config/params';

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
const LOAD_TIMEOUT_SEC = P.scene.loadTimeoutSec;

export class BootScene extends Phaser.Scene {
  private settled = false;
  /** 内置字体加载结果，供验收/开发浮层查看（规格要求中文加载失败即为验收失败）。 */
  /** 图标烘焙结果，供验收查看。 */
  public iconBakeReport: IconBakeReport | null = null;

  public constructor() {
    super('BootScene');
  }

  public preload(): void {
    // 加载顺序已改为「页面加载即建游戏、加载完成再亮按钮」：这里不再需要等外部触发，
    // 本场景一进 preload 就开始拉资源，并把进度报给开始遮罩的进度条。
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
    this.createFxTextures();
    // HUD 读数的位图字体（同一张图集的 BitmapText，避免每个 Text 一张独立纹理）。
    // 必须在这里（而不是 preload）：preload 阶段渲染器还没就绪，createCanvas 建出的
    // 图集上传后字形全是空的（实测 HUD 数字整体消失）；而 UIScene 侧有幂等兜底
    // （见 UIScene.create 的第一行注释），所以「UIScene 抢在 BootScene 之前」的
    // 竞态也不会再丢对象。
    bakeHudBitmapFont(this);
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

    // GPU 预热（用户 2026-10-25 指令）：着色器编译/纹理上传/FBO 分配全部
    // 在加载遮罩下完成——冷启动首战不再吃懒编译尖峰（见 visual/GpuPrewarm.ts）。
    // world-atlas 也在这里烘（原先首次进战斗才烘：canvas 绘制 + 上传的
    // 一次性尖峰；bakeWorldAtlas 有 exists 守卫，GameScene 里的调用会自然跳过）。
    bakeWorldAtlas(this, ENEMY_ATLAS_KEYS);
    gpuPrewarm(this);

    // 大厅内容预热（用户 2026-12-11）：「开场黑幕直接用 Phaser 画游戏图标」。
    // DOM 面板在加载期画不出来（合成器不进入 raster），但 Phaser 的内容在同一张画布上，
    // 黑幕盖的是最终画面，渲染管线/字形图集/混合状态都是真发生的——所以这一层预热有效。
    // `?nophasewarm` 用于 A/B 对比大厅首帧。
    const phaseWarmEnabled = !(typeof location !== 'undefined' && /[?&]nophasewarm\b/.test(location.search));
    if (phaseWarmEnabled) {
      const report = lobbyPrewarm(this);
      (window as unknown as { __phasePrewarm?: unknown }).__phasePrewarm = report;
      if (!report.ok && report.skipped && report.skipped !== 'not-webgl') {
        console.warn('[BootScene] 大厅预热跳过:', report.skipped);
      }
    }

    // 内置字体已移除（用户要求回退到系统默认字体，见 visual/fontStack.ts）：
    // 族名随时可用，不再需要「等字体加载完再建文本」，也就没有异步竞态。
    // 等 overlay 淡出并把档案读回来即可进大厅。
    //
    // 开场过场（用户 m03169）：开始界面点击「开始游戏」后，大厅不再提前建好晾在
    // 遮罩后面，而是在穿越光场的峰值时刻由 DOM 侧放行——于是「地板回正 →
    // 地物渐渐出现」这段才真的有东西可揭幕。flag 未置位时（dev 直开、跳过路径、
    // 异常）走 else 分支，行为与改动前逐字节一致。
    this.time.delayedCall(800, () => {
      void loadProfileFromStorage().then((result) => {
        if (result.status === 'failed') {
          const shown = saveWarning.show(
            {
              retry: () => this.retryHydration(),
              // 不可逆：本页从此不再落盘，唯一恢复途径是整页重载
              giveUp: () => {
                acknowledgeNoSave();
                this.enterLobby();
              }
            },
            result.error
          );
          // 警告 DOM 缺失时不能停在启动遮罩后面：只能按「本次不保存」进大厅并锁写
          if (!shown) {
            acknowledgeNoSave();
            this.enterLobby();
          }
          return;
        }
        this.enterLobby();
      });
    });
  }

  /** 警告里的「重试读取」：进入游戏前允许重新水合；成功才关面板放行大厅。 */
  private retryHydration(): void {
    void loadProfileFromStorage().then((result) => {
      if (result.status === 'failed') {
        saveWarning.settle(result.error);
        return;
      }
      saveWarning.settle(null);
      this.enterLobby();
    });
  }

  /** 读档成功后进大厅：开场过场的放行钩子优先，否则直接切场景。 */
  private enterLobby(): void {
    if (!this.sys.isActive()) return;
    const intro = window as unknown as {
      __introHoldLobby?: boolean;
      __introHoldLobbyRelease?: () => void;
    };
    if (intro.__introHoldLobby) {
      intro.__introHoldLobbyRelease = () => {
        // 兜底：重复放行（兜底轮询 / 跳过路径）只允许启动一次
        if (this.scene.isActive('LobbyScene') || this.scene.isSleeping('LobbyScene')) return;
        this.scene.start('LobbyScene');
      };
      return;
    }
    this.scene.start('LobbyScene');
  }

  /**
   * 粒子图集：四张柔边形状烘进**一张** 64×128 的 canvas 纹理，再按帧切出来。
   *
   * 为什么必须是一张图（2026-10-22 性能返修）：粒子改用 `SpriteGPULayer` 渲染后，
   * 整层只能绑一张纹理 —— 引擎文档明确写「It can only use one texture, and that
   * texture must be a single image」。一张图 + 4 个 frame ⇒ 所有粒子一次 draw call，
   * 而改造前是每颗粒子一个 Image，真机实测 48 个可见对象就到 89 draw/frame。
   *
   * 尺寸刻意做小（10~48px）：柔边在 ADD 混合下叠加不会出现方块接缝，小尺寸则保证
   * 高密度爆发时单颗粒子不糊成一片。纯白烘焙 —— 颜色由 FxPool 按调用 setTint，
   * 一套纹理覆盖全部配色。
   *
   * 布局（64×128，两个维度都是 2 的幂，避免 GPU 采样坐标精度导致的接缝）：
   *   (0,0)   12×12 fx-spark
   *   (14,0)  10×10 fx-shard
   *   (26,0)  24×24 fx-glow
   *   (0,26)  48×48 fx-ring
   */
  private createFxTextures(): void {
    const ATLAS = 'fx-atlas';
    if (this.textures.exists(ATLAS)) return;
    const tex = this.textures.createCanvas(ATLAS, 64, 128);
    if (!tex) return;
    const ctx = tex.getContext();
    ctx.clearRect(0, 0, 64, 128);

    // 主力形状：核心亮、外围三段渐隐的软光点
    ctx.save();
    ctx.translate(0, 0);
    {
      const grd = ctx.createRadialGradient(6, 6, 0, 6, 6, 6);
      grd.addColorStop(0, 'rgba(255,255,255,1)');
      grd.addColorStop(0.3, 'rgba(255,255,255,0.9)');
      grd.addColorStop(0.62, 'rgba(255,255,255,0.32)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, 12, 12);
    }
    ctx.restore();

    // 碎屑：带软边的小菱形，配合自旋读作"碎片飞溅"
    ctx.save();
    ctx.translate(14, 0);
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
    ctx.restore();

    // 更宽更淡的辉光：用于枪口、命中光晕等"照亮周围"的效果
    ctx.save();
    ctx.translate(26, 0);
    {
      const grd = ctx.createRadialGradient(12, 12, 0, 12, 12, 12);
      grd.addColorStop(0, 'rgba(255,255,255,0.85)');
      grd.addColorStop(0.45, 'rgba(255,255,255,0.3)');
      grd.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grd;
      ctx.fillRect(0, 0, 24, 24);
    }
    ctx.restore();

    // 冲击环：细描边圆，放大淡出即成冲击波
    ctx.save();
    ctx.translate(0, 26);
    ctx.filter = 'blur(0.6px)';
    ctx.strokeStyle = 'rgba(255,255,255,1)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(24, 24, 21, 0, Math.PI * 2);
    ctx.stroke();
    ctx.filter = 'none';
    ctx.restore();

    tex.refresh();

    // 帧名与 FX_TEX 的键一一对应：FxPool 传进来的就是这些名字（见 utils/Fx.ts）。
    if (!tex.has('fx-spark')) tex.add('fx-spark', 0, 0, 0, 12, 12);
    if (!tex.has('fx-shard')) tex.add('fx-shard', 0, 14, 0, 10, 10);
    if (!tex.has('fx-glow')) tex.add('fx-glow', 0, 26, 0, 24, 24);
    if (!tex.has('fx-ring')) tex.add('fx-ring', 0, 0, 26, 48, 48);
  }
}

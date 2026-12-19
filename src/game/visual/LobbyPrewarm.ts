import Phaser from 'phaser';
import { FONT_STACK } from './fontStack';

/**
 * 大厅内容预热：在**启动黑幕还盖着**的时候，用真实渲染路径把「大厅里才会出现的东西」
 * 先画一遍（用户 2026-12-11 指令：「开场黑幕直接用 Phaser 画，触发合成器预热」）。
 *
 * ## 为什么这件事可行，而 DOM 预热不行
 *
 * DOM 面板的光栅化由合成器按 **DOM 层**调度，加载期没有帧 → 不画（详见
 * docs/升级实施记录/动画触发不稳定-预热与will-change-01.md §7~§9）。
 * 但 Phaser 的内容全在**同一张 WebGL 画布**里：黑幕盖着的只是画布的最终画面，
 * 渲染管线、纹理上传、字形图集、着色器编译、混合状态都是真实发生的，预热天然有效。
 *
 * ## 预热什么（对齐 LobbyScene 的首次绘制）
 *
 * 1. **文本字形图集**：Phaser 的 `Text` 每个「字体 + 字号 + 样式」组合都要用
 *    canvas 画出字形再上传成纹理。大厅用到 24/16/prompt/站点标签等多档字号，
 *    首次绘制时逐档现做——这里把 8 档字号一次性做掉；
 * 2. **混合模式**：大厅/战斗用到 NORMAL/ADD/SCREEN/MULTIPLY 四套状态，
 *    首次使用会切管线状态；
 * 3. **Graphics**：站点体块是描边 + 填充的几何绘制，首次会编译/切换对应批处理；
 * 4. **滤镜着色器**：大厅 `WorldPostFx` 构造时给相机挂 `addVignette`，战斗里还会用
 *    物件 `addGlow`——第一个滤镜的使用会**现场编译着色器**，这是首帧尖峰的大头。
 *    在黑幕下把它们各编译一次（相机允许渲染两帧后摘掉）。
 *
 * 全部临时对象都画进一张 16×16 的动态纹理（绑定即上传，绘制被裁剪，成本可忽略），
 * 随后销毁——和 `GpuPrewarm` 里已有的做法同源。
 */
export interface LobbyPrewarmReport {
  ok: boolean;
  /** 耗时（ms），写进 window.__phasePrewarm 供验收 */
  ms: number;
  /** 预热了几档字号 */
  textSizes: number;
  /** 预热了几种混合模式 */
  blendModes: number;
  /** 是否画了 Graphics */
  graphics: boolean;
  /** 是否预热了相机暗角滤镜（WorldPostFx 用的那支） */
  vignette: boolean;
  /** 是否预热了物件辉光滤镜（GameScene 用的那支） */
  glow: boolean;
  /** 跳过原因（非 WebGL / 纹理创建失败） */
  skipped: string | null;
}

/** 大厅/战斗里出现过的字号档位（世界空间标签按 CSS→设计像素换算后落在这里附近）。 */
const WARM_TEXT_SIZES = [10, 11, 12, 13, 14, 16, 18, 24];

/** 大厅与战斗实际用到的混合模式。 */
const WARM_BLEND_MODES = [
  Phaser.BlendModes.NORMAL,
  Phaser.BlendModes.ADD,
  Phaser.BlendModes.SCREEN,
  Phaser.BlendModes.MULTIPLY
];

const EMPTY = (skipped: string): LobbyPrewarmReport => ({
  ok: false,
  ms: 0,
  textSizes: 0,
  blendModes: 0,
  graphics: false,
  vignette: false,
  glow: false,
  skipped
});

export function lobbyPrewarm(scene: Phaser.Scene): LobbyPrewarmReport {
  const renderer = scene.sys.renderer as unknown as { type: number } | null;
  if (!renderer || renderer.type !== Phaser.WEBGL) return EMPTY('not-webgl');

  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const temps: Phaser.GameObjects.GameObject[] = [];
  const drawables: unknown[] = [];
  let textSizes = 0;
  let blendModes = 0;
  let usedGraphics = false;
  let warmedVignette = false;
  let warmedGlow = false;

  const dt = scene.textures.addDynamicTexture('__lobby_prewarm__', 16, 16);
  if (!dt) return EMPTY('no-dynamic-texture');

  try {
    // 1) 字形图集：每档字号一个 Text（字体取大厅实际用的 FONT_STACK）
    for (const size of WARM_TEXT_SIZES) {
      const text = scene.add
        .text(0, 0, '反应核心站', {
          fontFamily: FONT_STACK,
          fontSize: `${size}px`,
          color: '#FDE047'
        })
        .setShadow(1, 1, '#000000', 2.5);
      temps.push(text);
      drawables.push(text);
      textSizes += 1;
    }

    // 2) 混合模式：同一张角色纹理在四套状态下各画一次（触发状态切换/批处理）
    const textureKey = scene.textures.exists('hydrogen-core') ? 'hydrogen-core' : null;
    if (textureKey) {
      for (const mode of WARM_BLEND_MODES) {
        const img = scene.add.image(0, 0, textureKey).setBlendMode(mode);
        temps.push(img);
        drawables.push(img);
        blendModes += 1;
      }
    }

    // 3) Graphics：站点体块那种「填充 + 描边」各来一次
    try {
      const graphics = scene.add.graphics();
      graphics.fillStyle(0x1c3a5a, 1);
      graphics.fillRect(0, 0, 8, 8);
      graphics.lineStyle(2, 0x6fd2ff, 1);
      graphics.strokeRect(0, 0, 8, 8);
      temps.push(graphics);
      drawables.push(graphics);
      usedGraphics = true;
    } catch {
      /* Graphics 预热失败不影响启动 */
    }

    // 4) 滤镜着色器预热
    //   4a) 相机暗角：挂上之后 BootScene 会照常渲染两帧，着色器就在那时编译好；
    //       两帧后摘掉，避免影响加载画面的观感。
    try {
      const camera = scene.cameras.main;
      const vignette = camera.filters.external.addVignette(0.5, 0.5, 0.92, 0.1, 0x000000);
      warmedVignette = Boolean(vignette);
      scene.time?.delayedCall?.(60, () => {
        try {
          camera.filters.external.remove(vignette);
        } catch {
          /* 已随场景销毁 */
        }
      });
    } catch {
      /* 滤镜 API 不可用：退回懒编译 */
    }
    //   4b) 物件辉光：挂在临时贴图上画一次（GameScene 的门/站点辉光同源）
    try {
      const glowTarget = scene.add.image(0, 0, textureKey ?? '__hover__');
      glowTarget.filters?.internal?.addGlow(0x67e8f9, 1, 0, 1, false, 3, 14);
      temps.push(glowTarget);
      drawables.push(glowTarget);
      warmedGlow = true;
    } catch {
      /* 同上 */
    }

    dt.draw(drawables, 0, 0);
    dt.render();
  } catch (error) {
    console.warn('[lobbyPrewarm] 预热绘制失败，退回懒编译行为:', error);
  } finally {
    for (const temp of temps) temp.destroy();
    scene.textures.remove('__lobby_prewarm__');
  }

  const ended = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    ok: true,
    ms: Math.round(ended - started),
    textSizes,
    blendModes,
    graphics: usedGraphics,
    vignette: warmedVignette,
    glow: warmedGlow,
    skipped: null
  };
}

import Phaser from 'phaser';
import { ShapeBatch } from '../fx/ShapeBatch';
import { HUD_FONT } from './bitmapFont';
import { FX_ATLAS, FX_TEX } from '../utils/Fx';

/**
 * GPU 预热（用户 2026-10-25 指令：加载阶段预热资源/着色器，消冷启动尖峰）。
 *
 * ## 要解决的问题（实测背景）
 *
 * 冷启动首战有明显帧尖峰：着色器懒编译 + 纹理首次上传 + FBO 首次分配都
 * 发生在第一次使用的战斗瞬间（报告-21 §四：markBatch/新 BitmapText 首用
 * 即触发）。WebGL 的编译/上传是同步阻塞的，单次可达 50–200ms。
 *
 * ## 为什么预热一次全实例受益
 *
 * `ShaderProgramFactory` 有**渲染器级缓存**（「the same combination is
 * never compiled more than once」，按 shader 源+additions+features 取键）——
 * 程序缓存跨实例存活，预热用临时实例编译后销毁，真实实例（战斗期的
 * arcBatch/shotBatch/markBatch/WorldLayer 六带/FxPool）直接命中缓存。
 *
 * ## 预热清单
 *
 *  1. **全部纹理上传**：把已加载的每张纹理画进一张 4×4 动态纹理（绑定即
 *     上传，绘制被裁剪到 4×4，成本可忽略）；
 *  2. **默认批处理 + BitmapText 程序**：画一个临时 BitmapText（走真实
 *     渲染路径，Quad/BitmapText 批处理器编译）；
 *  3. **ShapeBatch 程序**（arcBatch×3/shotBatch/markBatch 同源同配置）；
 *  4. **SpriteGPULayer 程序**（WorldLayer 六带 + FxPool，含 tint/scroll
 *     特征集）；
 *  5. **屏幕尺寸 FBO**（HudCache/AO 合成层的显存池预热）。
 *
 * 在 BootScene 资源加载完成后调用（DOM 加载遮罩仍覆盖，用户无感）。
 */
export function gpuPrewarm(scene: Phaser.Scene): void {
  const renderer = scene.sys.renderer as unknown as {
    type: number;
    width: number;
    height: number;
  } | null;
  if (!renderer || renderer.type !== Phaser.WEBGL) return;

  // 1+2) 纹理上传 + 批处理程序：一张 4×4 动态纹理承载全部预热绘制
  const keys = scene.textures.getTextureKeys();
  const dt = scene.textures.addDynamicTexture('__prewarm__', 4, 4);
  if (!dt) return;
  const entries: unknown[] = [];
  for (const key of keys) {
    const tex = scene.textures.get(key);
    if (tex) entries.push(tex);
  }
  // BitmapText 走一遭真实批处理路径（含 hud-mono 图集上传）
  const warmText = scene.add.bitmapText(0, 0, HUD_FONT, '0123456789', 8);
  entries.push(warmText);
  try {
    dt.draw(entries, 0, 0);
    dt.render();
  } catch {
    // 单张纹理绘制异常不阻塞启动（占位/缺帧纹理的兜底路径）
  }
  warmText.destroy();
  scene.textures.remove('__prewarm__');

  // 3) ShapeBatch 程序：临时实例直接请求 program suite（工厂缓存命中真实实例）
  try {
    const sb = new ShapeBatch(scene, 1, Phaser.BlendModes.ADD, -10000);
    sb.begin();
    sb.disc(2, 2, 1, 0xffffff, 0.01);
    const pm = (sb as unknown as { programManager?: { getCurrentProgramSuite(): unknown } }).programManager;
    pm?.getCurrentProgramSuite();
    sb.destroy();
  } catch {
    // 预热失败不影响游戏（最坏回到懒编译行为）
  }

  // 4) SpriteGPULayer 程序：成员特征集对齐运行期（tint 四角 + scrollFactor）
  try {
    const layer = scene.add.spriteGPULayer(FX_ATLAS, 1);
    layer.addMember({
      frame: FX_TEX.spark, x: 2, y: 2, scaleX: 0, scaleY: 0, alpha: 0,
      tintTopLeft: 0xffffff, tintTopRight: 0xffffff,
      tintBottomLeft: 0xffffff, tintBottomRight: 0xffffff,
      scrollFactorX: 1, scrollFactorY: 1
    });
    const node = (layer as unknown as { submitterNode?: { programManager?: { getCurrentProgramSuite(): unknown } } }).submitterNode;
    node?.programManager?.getCurrentProgramSuite();
    layer.destroy();
  } catch {
    // 同上
  }

  // 5) 屏幕尺寸 FBO：分配+clear 一轮（驱动显存池预热；HudCache/AO 首帧免分配尖峰）
  try {
    const w = Math.max(4, Math.floor(renderer.width));
    const h = Math.max(4, Math.floor(renderer.height));
    const big = scene.textures.addDynamicTexture('__prewarm_fbo__', w, h);
    if (!big) return;
    big.clear();
    big.render();
    scene.textures.remove('__prewarm_fbo__');
  } catch {
    // 同上
  }
}

import { chromium, type Browser } from 'playwright';

/**
 * 浏览器启动的统一入口（2026-12-11）。
 *
 * ## 为什么需要它
 *
 * 之前每个脚本/测试都硬写 `--use-gl=swiftshader --enable-unsafe-swiftshader`：
 * SwiftShader 是**纯软件**光栅化，同一台机器上实测战斗帧率只有 12–14fps
 * （1600×900），所有「等 6 秒再看」的验证都被拖成脆弱的时序赌博。
 *
 * 这台机器有 Intel UHD P630（`/dev/dri/renderD128`），让 ANGLE 走 Vulkan 即可用上真 GPU：
 *
 * | 配置 | WebGL 渲染器 | 战斗实测 |
 * |---|---|---|
 * | `--use-gl=swiftshader`（旧默认） | SwiftShader | 12–14 fps |
 * | `--use-gl=egl` | SwiftShader（等价） | 10.3 fps |
 * | `--use-gl=angle --use-angle=gl` + Xvfb | 无 WebGL → Phaser 掉 Canvas | 60.6 fps（**假快**，无 shader/ADD） |
 * | `--use-gl=angle --use-angle=vulkan` + `--enable-gpu` | Intel UHD P630 (Vulkan) | **76.8 fps** |
 *
 * 所以「换成 Firefox 会更快」不成立：同一环境里 Playwright Firefox headless 是 35.3fps、
 * Xvfb headed 只有 10.5fps（llvmpipe）。慢的根因是软件光栅化，不是引擎。
 *
 * ## 策略
 *
 * 先试 GPU（Vulkan），拿不到 WebGL 就自动回落到 SwiftShader —— CI/无 GPU 机器照常能跑。
 */
const GPU_ARGS = [
  '--use-gl=angle',
  '--use-angle=vulkan',
  '--enable-gpu',
  '--ignore-gpu-blocklist',
  '--enable-features=Vulkan',
  '--no-sandbox'
];

const SOFTWARE_ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'];

/** 启动后探一次 WebGL：拿不到上下文说明这套参数在这台机器上不成立。 */
async function hasWebgl(browser: Browser): Promise<boolean> {
  const page = await browser.newPage();
  try {
    return await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
      return Boolean(gl);
    });
  } catch {
    return false;
  } finally {
    await page.close();
  }
}

export interface LaunchResult {
  browser: Browser;
  /** 实际生效的后端：'gpu' 或 'swiftshader'。 */
  backend: 'gpu' | 'swiftshader';
}

/**
 * 预到 GPU 优先的 Chromium。调用方负责 `browser.close()`。
 *
 * @param opts.headless 默认 true
 * @param opts.extraArgs 追加参数（如 `--autoplay-policy=no-user-gesture-required`）
 */
export async function launchChromium(opts: { headless?: boolean; extraArgs?: string[] } = {}): Promise<LaunchResult> {
  const headless = opts.headless ?? true;
  const extra = opts.extraArgs ?? [];
  const gpu = await chromium.launch({ headless, args: [...GPU_ARGS, ...extra] });
  if (await hasWebgl(gpu)) return { browser: gpu, backend: 'gpu' };
  await gpu.close();
  const soft = await chromium.launch({ headless, args: [...SOFTWARE_ARGS, ...extra] });
  return { browser: soft, backend: 'swiftshader' };
}

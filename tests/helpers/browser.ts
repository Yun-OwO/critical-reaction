/**
 * 真浏览器回归测试的共享驱动。
 *
 * ## 为什么要真浏览器
 *
 * 雾层（`VaporRenderer`）的性质有三类在 jsdom / DOM 桩下测不出来：
 *   - 混合模式要读**真实的** `Phaser.BlendModes` 常量；
 *   - 遮挡度要走完 `accumulateDensity → blur → composite`，而 composite 依赖
 *     Canvas 2D 的 `ImageData`（`Object.assign` 出来的桩塞不进私有字段）；
 *   - 深度得和场上真实实体比，写死数字没有意义。
 *
 * ## 为什么自己起 dev server（而不是让外部先起服务）
 *
 * `npm test` 必须一条命令自洽：谁 clone 下来直接跑测试都不该先手动敲 `npm run dev`。
 * 所以这里用 vite 的编程式 API 在测试进程内起服务：
 *   - `port: 0`（vite 语义：端口被占就自动往后找）→ **不假设 5173 空闲**；
 *   - `root` 显式指向仓库根 → 不依赖 vitest 的 cwd；
 *   - 服务在 `afterAll` / 进程退出时关闭 → 不留残留 vite 进程。
 *
 * ## 本机性能约束（重要）
 *
 * 本机只有 SwiftShader 软件光栅，实测约 1.2–3.5fps。因此：
 *   - 页面默认超时给到 180s（Phaser 场景创建 + 资源加载都按秒算）；
 *   - **不靠固定时长等待**推进游戏，而是直接驱动 `Game.step()`（见 `advanceFrames`）；
 *     真实 RAF 在本机可能几十秒才走一帧，任何「等 180ms」的写法都会落在两帧之间。
 */

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';

/** 仓库根目录（本文件位于 `tests/helpers/` 下，往上两级）。 */
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Chromium 启动参数。
 *
 * 与 `tools/*.mjs` 那批回归工具同一套：指定 ANGLE + SwiftShader 软件光栅，
 * 并显式放开 `unsafe-swiftshader`（否则新版 Chromium 直接拒绝建 WebGL 上下文）。
 */
const CHROMIUM_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--no-sandbox'
];

/**
 * 页面级默认超时（毫秒）。
 *
 * 软件光栅下 Phaser 建一个场景要好几秒，`waitForFunction` 等 LobbyScene/GameScene
 * 也要几十秒；默认 30s 不够。
 */
export const BROWSER_TIMEOUT = 180_000;

/** 页面错误收集：每个 page 一份，供失败时报告真实原因。 */
const pageErrors = new WeakMap<Page, string[]>();

let browserPromise: Promise<Browser> | null = null;
let serverPromise: Promise<ViteDevServer> | null = null;
let baseUrl: string | null = null;

/** 关闭兜底：vitest worker 正常退出会走 `afterAll`，异常退出走这里。 */
process.once('beforeExit', () => {
  void closeBrowser();
});

/**
 * 起 vite dev server（幂等，全进程共享一个）。
 *
 * `port: 0` 在 vite 里不是「让内核分配端口」，而是「用默认端口 5173，
 * 被占就自动往后找」（见 vite 内部 `httpServerStart`：EADDRINUSE 且
 * `strictPort: false` → `listen(++port)`）。效果上满足需求：**不假设 5173 空闲**。
 */
async function ensureServer(): Promise<ViteDevServer> {
  const server = await createServer({
    root: ROOT,
    configFile: resolve(ROOT, 'vite.config.ts'),
    // 只报 error，避免 vite 的 info 日志淹没 vitest 输出。
    logLevel: 'error',
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: false
    }
  });
  await server.listen();
  const url = server.resolvedUrls?.local?.[0];
  if (!url) {
    await server.close();
    throw new Error('vite dev server 已启动但没有给出可用的本地地址（resolvedUrls.local 为空）');
  }
  baseUrl = url;
  return server;
}

/**
 * 拿到 dev server 的地址。
 *
 * @throws 启动失败时抛出原始错误。
 */
export async function getServerUrl(): Promise<string> {
  if (!serverPromise) {
    serverPromise = ensureServer();
    // 防止 serverPromise 在没人 await 时被当成 unhandled rejection。
    void serverPromise.catch(() => undefined);
  }
  const server = await serverPromise;
  if (!baseUrl) {
    throw new Error('vite dev server 已启动但没有给出可用的本地地址');
  }
  void server;
  return baseUrl;
}

/**
 * 拿到共享的 Chromium 实例（单例，懒启动）。
 *
 * 多个 test 复用同一个浏览器实例，各自开自己的 page —— 每次 `launch` 在本机
 * 要好几秒（软件光栅初始化），复用能把整轮测试的启动开销压到一次。
 */
export async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = chromium.launch({ args: CHROMIUM_ARGS });
    // 同上：避免浏览器启动失败时变成 unhandled rejection。
    void browserPromise.catch(() => undefined);
    // dev server 与浏览器启动互不依赖，并行开始省时间。
    void getServerUrl().catch(() => undefined);
  }
  return browserPromise;
}

/**
 * 推进 n 个游戏帧。
 *
 * **不靠 `waitForTimeout` 猜帧数**：本机 RAF 约 1.2–3.5fps，固定等待会落在
 * 两帧之间，把「还没合成」误判成「逻辑坏了」。这里直接调用 Phaser 的
 * `Game.step(time, delta)`（真实 RAF 回调走的就是它），一次 evaluate 里连推 n 帧。
 *
 * 注意 Phaser 4 的 `Game` 只有 `step()`，**没有** `update()`。
 */
export async function advanceFrames(page: Page, frames: number): Promise<void> {
  await page.evaluate((count) => {
    const g = (window as unknown as { __game: { step(t: number, d: number): void; loop: { time: number } } }).__game;
    for (let i = 0; i < count; i += 1) {
      g.step(g.loop.time + 16.67 * (i + 1), 16.67);
    }
  }, frames);
}

/**
 * 把页面带到**已进入 GameScene 的运行态**。
 *
 * 流程与 `tools/vapor-cloud-check.mjs` 已验证的路径一致：
 *   1. 打开 dev server 首页；
 *   2. 点「开始游戏」→ index.html 派发 `start-preload` → main.ts 建 Phaser.Game；
 *   3. 等 LobbyScene 激活；
 *   4. 调 `LobbyScene.interact('start')` → `scene.start('GameScene')`；
 *   5. 等 GameScene 激活；
 *   6. 推几帧，并等到玩家深度被写过（`updateLighting` 里 `player.setDepth`），
 *      否则深度断言会读到未初始化时的 0。
 *
 * @param page 由调用方创建（并负责 close）的 page。
 * @throws 任意一步失败时抛出，并附带该页收集到的 console / pageerror 原文。
 */
export async function openGameScene(page: Page): Promise<void> {
  page.setDefaultTimeout(BROWSER_TIMEOUT);
  page.setDefaultNavigationTimeout(BROWSER_TIMEOUT);

  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on('pageerror', (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  const url = await getServerUrl();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.locator('#start-game').click({ noWaitAfter: true });

    await page.waitForFunction(
      () => Boolean((window as unknown as { __game?: { scene: { isActive(k: string): boolean } } }).__game?.scene.isActive('LobbyScene')),
      undefined,
      { polling: 100 }
    );

    await page.evaluate(() => {
      const g = (window as unknown as { __game: { scene: { getScene(k: string): unknown } } }).__game;
      const lobby = g.scene.getScene('LobbyScene') as { interact(action: string): void };
      lobby.interact('start');
    });

    await page.waitForFunction(
      () => Boolean((window as unknown as { __game?: { scene: { isActive(k: string): boolean } } }).__game?.scene.isActive('GameScene')),
      undefined,
      { polling: 100 }
    );

    // 推几帧，让 create/updateLighting 真正跑起来（玩家深度在 updateLighting 里写）。
    await advanceFrames(page, 3);

    // 玩家深度基准：depthFromXZ(player.y, 100) >= 100。没写之前是 0，深度断言会误判。
    await page.waitForFunction(
      () => {
        const g = (window as unknown as { __game?: { scene: { getScene(k: string): unknown } } }).__game;
        const scene = g?.scene.getScene('GameScene') as { player?: { depth?: number } } | undefined;
        const depth = scene?.player?.depth;
        return typeof depth === 'number' && depth >= 100;
      },
      undefined,
      { polling: 100 }
    );
  } catch (err) {
    const detail = errors.length > 0 ? errors.join('\n') : '(页面没有报错)';
    throw new Error(`openGameScene 失败：${(err as Error).message}\n--- 页面错误 ---\n${detail}`);
  }
}

/**
 * 取某个 page 收集到的 console.error / pageerror 原文。
 *
 * 供测试在断言失败时把「真实原因」带出来（软件光栅下报错常被超时掩盖）。
 */
export function getPageErrors(page: Page): string[] {
  return [...(pageErrors.get(page) ?? [])];
}

/**
 * 关闭共享浏览器与 dev server。
 *
 * 放在 `afterAll` 里调用；`beforeExit` 兜底。重复调用是安全的。
 */
export async function closeBrowser(): Promise<void> {
  const pendingBrowser = browserPromise;
  browserPromise = null;
  if (pendingBrowser) {
    const browser = await pendingBrowser.catch(() => null);
    if (browser) await browser.close().catch(() => undefined);
  }

  const pendingServer = serverPromise;
  serverPromise = null;
  if (pendingServer) {
    const server = await pendingServer.catch(() => null);
    if (server) await server.close().catch(() => undefined);
  }

  baseUrl = null;
}

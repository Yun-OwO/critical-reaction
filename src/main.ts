import Phaser from 'phaser';
import { BootScene } from './game/scenes/BootScene';
import { GameScene } from './game/scenes/GameScene';
import { LabScene } from './game/scenes/LabScene';
import { LobbyScene } from './game/scenes/LobbyScene';
import { UIScene } from './game/scenes/UIScene';
import { lockLandscapeOrientation, mountMenuUi } from './ui/Menu';
import { flushHaptic } from './game/utils/haptic';
import { beginPanelPrewarm, endPanelPrewarm, prewarmPanelRender } from './ui/Menu';
import { prewarmUiAnimations } from './ui/prewarm';
import { getSettings, getResolutionForAspectRatio } from './game/state/SettingsState';
import { KEYWORDS } from './game/data/keywords';
import { bindKeywordTooltip } from './ui/keywordTooltip';
// 样式统一入口（拆到 src/ui/styles/*.css，保存即热更新；预览页用的是同一份）
import './ui/styles/index';


const settings = getSettings();
const resolution = getResolutionForAspectRatio(settings.aspectRatio, settings.resolutionTier);

const gameConfig: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game-root',
  width: resolution.width,
  height: resolution.height,
  backgroundColor: '#0E1524',
  input: {
    activePointers: 4
  },
  fps: {
    // 不再设置 target（用户 2026-11-28：不假设玩家面板是 120Hz）。
    // Phaser 的 targetFps 只用于帧时间平滑的初始/钳制值与 FPS 统计，**不会限帧**；
    // 帧率完全由 TimeStep.fpsLimit 决定：大厅 0（无上限），战斗=设置档位。
    forceSetTimeOut: false
  },
  render: {
    antialias: true,
    pixelArt: false,
    // 保持块状像素的同时让缩放边缘平滑（雾贴图放大、SubSpriteGPULayer 等都走此 shader 路径）；
    // 与 antialias 配合：抗锯齿负责几何边缘，smoothPixelArt 负责纹理缩放边缘。
    smoothPixelArt: true,
    roundPixels: true,
    powerPreference: 'high-performance',
    transparent: false
  },
  physics: {
    default: 'arcade',
    arcade: {
      gravity: { x: 0, y: 0 },
      debug: false,
      // 物理固定步 120fps：渲染帧与物理步错位时的微抖被细分（高刷屏更明显），轨迹仍确定性
      fps: 120
    }
  },
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: resolution.width,
    height: resolution.height
  },
  scene: [BootScene, LabScene, LobbyScene, GameScene, UIScene]
};

/**
 * 真机诊断口开关。
 *
 * 真机（手机 WebView）里拿不到 `import.meta.env.DEV`，生产包默认不暴露游戏实例，
 * 于是「帧率到底被什么吃掉」「雾到底画没画出来」这两类问题在真机上无法测量，
 * 只能靠桌面浏览器猜——而桌面浏览器走软件光栅，帧时间完全不代表手机。
 *
 * 这里开一个显式开关：把 `critical-reaction-diag` 设为 `on` 后，
 * `window.__game` 会被暴露，可用于在真机上切场景、读 `loop.actualFps`、
 * 临时关掉某个子系统做 A/B。默认关闭，产品行为不变。
 */
function diagEnabled(): boolean {
  try {
    return window.localStorage.getItem('critical-reaction-diag') === 'on';
  } catch {
    return false;
  }
}

// 等待开始界面点击后再创建游戏（触发 preload）
function initGame(): void {
  // 内部分辨率在此刻按当前视口重算：开始菜单里可能已切全屏，
  // 模块加载时算的比例是全屏前的旧窗口尺寸，直接沿用会得到错误比例
  const bootSettings = getSettings();
  const current = getResolutionForAspectRatio(bootSettings.aspectRatio, bootSettings.resolutionTier);
  gameConfig.width = current.width;
  gameConfig.height = current.height;
  if (gameConfig.scale) {
    gameConfig.scale.width = current.width;
    gameConfig.scale.height = current.height;
  }
  const game = new Phaser.Game(gameConfig);
// 本作强制横屏：启动就尝试锁一次（全屏态才生效，失败静默；APK 侧由 manifest 的 userLandscape 保证）
lockLandscapeOrientation();

  mountMenuUi(game);
  // 预热 HTML UI 动画：趁启动黑幕还盖着屏幕，把每个面板**真实渲染一遍**（showPanel + render*）
  // 再收回，连同遮罩里的动态卡片模板一起热身。放在 mountMenuUi 之后是必须的——
  // 面板内容是打开时才生成的，提前预热只能热身空壳（实测 190ms vs 191ms，零收益）。
  // 预热期间挂起渲染门控，避免 showPanel 让主循环睡掉、冻住启动预载进度。
  if (prewarmAllowed()) {
    void prewarmUiAnimations({
      renderPanel: (id) => prewarmPanelRender(id as Parameters<typeof prewarmPanelRender>[0]),
      beginGate: beginPanelPrewarm,
      endGate: endPanelPrewarm,
      // 补热必须等大厅真的跑起来：启动画面那层不透明整屏会把面板瓦片裁掉，
      // 那时「显示」等于没画（实测首次打开仍 67~83ms；进大厅后补热 → 17ms）。
      // 预热全部在**启动黑幕期间**完成：容器临时提到 z-index 最高（绕过合成器的遮挡裁剪），
      // 同时又挪到视口外（玩家看不见）——实测齿轮库首开 300~433ms → 17ms，
      // 且不再需要进大厅之后再补一轮（那会在大厅里造成 200~400ms 的掉帧）。
      // 光栅化预热在浏览器里做不出「零成本」：加载期没有帧、也就没有 raster（实测四种手段全无效），
      // 大厅里补则要吃掉 270~390ms（用户不接受牺牲大厅启动帧率），闲置分摊又量不出收益。
      // 因此默认全部关闭（= 与加入补热前一致），等真机 GPU 数据再决定是否打开：
      //   paintPass: true + paintPassTargets/settleMs  → 大厅一发补热
      //   idleWarm: true + idleWarmTargets             → 闲置分摊补热
      paintPass: false,
      idleWarm: false
    });
  }
  if (import.meta.env.DEV || diagEnabled()) {
    // 开发环境必暴露；真机（生产包）需显式打开诊断开关才暴露，
    // 用途是在手机上读 loop.actualFps、切场景、逐个关子系统做 A/B
    (window as unknown as { __game: Phaser.Game }).__game = game;
  }
}

// 预热在 initGame() 内部、mountMenuUi 之后触发（见文件末尾）：面板内容要等
// Menu 挂载后才可渲染，太早预热只能热身空壳（实测对首次打开耗时零改善）。
/** `?noprewarm` 仅用于 A/B 对比（对比「预热 / 不预热」的首次打开代价），正常路径不传。 */
function prewarmAllowed(): boolean {
  return !(typeof location !== 'undefined' && /[?&]noprewarm\b/.test(location.search));
}

// 启动顺序（用户 2026-11-18「先加载，加载完成后再出现开始按钮」）：
// 游戏与资源预载在页面加载时直接创建，BootScene 边预载边把进度报给开始遮罩；
// 预载完成后由遮罩的 finishLoad() 亮出「开始游戏」按钮。
// 按钮只承担「全屏 + 手势解锁音频」——不再触发游戏创建，避免点完按钮才看到加载条。
// 注意：不能保留 `start-preload` 监听并同时在这里直接初始化，
// 那样任何一次外部派发都会再建一个 Phaser.Game（双实例）。
initGame();

// 特殊名词解释（用户 2026-12-12「像杀戮尖塔一样」）：在 body 上绑一次委托，
// 卡片/遗物面板里所有 `.kw` 都共享同一个提示框；面板反复重渲染也不会重复绑监听器。
bindKeywordTooltip(
  document.body,
  new Map(KEYWORDS.map((k) => [k.id, { name: k.name, detail: k.detail }]))
);

// 解锁移动端震动：Android Chrome 要求用户手势激活 navigator.vibrate。
// 这里**只补发暂存震动、不再预热**——原先每次 pointerdown/keydown 都震 15ms，
// 表现为「每点一下屏幕都震」，把命中反馈淹没了（用户 2026-10-30 指令：
// 震动只做打击感增强，其他情况一律移除）。
// 用户手势本身会刷新 user activation，所以不必靠一次假震动来完成解锁。
const onDown = (): void => { flushHaptic(); };
const onMove = (): void => { flushHaptic(); };
window.addEventListener('pointerdown', onDown);
window.addEventListener('touchstart', onDown);
window.addEventListener('keydown', onDown);
window.addEventListener('pointermove', onMove);
window.addEventListener('touchmove', onMove);

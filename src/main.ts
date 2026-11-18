import Phaser from 'phaser';
import { FramePacer } from './game/visual/FramePacer';
import { BootScene } from './game/scenes/BootScene';
import { GameScene } from './game/scenes/GameScene';
import { LabScene } from './game/scenes/LabScene';
import { LobbyScene } from './game/scenes/LobbyScene';
import { UIScene } from './game/scenes/UIScene';
import { mountMenuUi } from './ui/Menu';
import { flushHaptic } from './game/utils/haptic';
import { getSettings, getResolutionForAspectRatio } from './game/state/SettingsState';

declare global {
  interface Window { __framePacer?: FramePacer }
}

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
    // target 120（= 面板 vsync 周期）：smoothDelta 的 10 帧历史以 target 为
    // 初始/钳制值，target=60 时会把「真实 120Hz 供给」的 8.3ms 帧间隔
    // 平均拖向 16.7ms（报告-19 双态供给 × 10 帧滑动平均），表现为 45fps
    // 驻留（天玑 9400 实报）。target 对齐面板后平滑器不再拖帧；
    // FramePacer 负责呈现频率（大厅 N=2 = 60）。
    target: 120,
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
  mountMenuUi(game);
  // 帧率钉子（大厅 60 / 战斗 120，见 visual/FramePacer.ts）：boot 后接管 tick 分频
  const pacer = new FramePacer();
  pacer.attach(game);
  (window as unknown as { __framePacer?: FramePacer }).__framePacer = pacer;
  if (import.meta.env.DEV || diagEnabled()) {
    // 开发环境必暴露；真机（生产包）需显式打开诊断开关才暴露，
    // 用途是在手机上读 loop.actualFps、切场景、逐个关子系统做 A/B
    (window as unknown as { __game: Phaser.Game }).__game = game;
  }
}

// 启动顺序（用户 2026-11-18「先加载，加载完成后再出现开始按钮」）：
// 游戏与资源预载在页面加载时直接创建，BootScene 边预载边把进度报给开始遮罩；
// 预载完成后由遮罩的 finishLoad() 亮出「开始游戏」按钮。
// 按钮只承担「全屏 + 手势解锁音频」——不再触发游戏创建，避免点完按钮才看到加载条。
// 注意：不能保留 `start-preload` 监听并同时在这里直接初始化，
// 那样任何一次外部派发都会再建一个 Phaser.Game（双实例）。
initGame();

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

/**
 * BGM 随机播放（参考 Chemic adven.js playRandomBgm）：随机选曲避免与上首重复，播完后自动随机下一首。
 *
 * 全游戏共享一份播放状态（模块级单例）：大厅与战斗共用同一池曲目，
 * 场景切换时继续播放而不会叠加/重启；音量跟随设置中的主音量。
 */
import Phaser from 'phaser';
import { getSettings } from '../state/SettingsState';

const BGM_KEYS = ['bgm-0', 'bgm-1', 'bgm-2', 'bgm-3', 'bgm-4'];
const BGM_VOLUME = 0.22;

let currentSound: Phaser.Sound.BaseSound | null = null;
let running = false;
let lastIndex = -1;

/**
 * 页面不可见时暂停 BGM（用户要求 2026-10-17）。
 *
 * 为什么必须是显式 pause 而不是靠浏览器的自动降级：
 *   - 标签页切到后台时浏览器不会停掉已播放的 WebAudio；
 *   - 玩家切出去再回来，常常听到「两首叠在一起」或「曲子已经播到一半」，
 *     因为 `complete` 事件在后台照常触发、随机切了下一首。
 *
 * 用 `visibilitychange` 而不是 window blur/focus：
 *   后者在点开 devtools、点到别的窗口时也会触发，太敏感。
 *   只有「页面真的被隐藏」才停。
 */
let hiddenPaused = false;

function installVisibilityPause(): void {
  if (typeof document === 'undefined') return;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (running && currentSound && !hiddenPaused) {
        currentSound.pause();
        hiddenPaused = true;
      }
    } else if (hiddenPaused) {
      hiddenPaused = false;
      if (running && currentSound) currentSound.resume();
    }
  });
}

export class BgmManager {
  private scene: Phaser.Scene;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    installVisibilityPause();
  }

  /** 启动 BGM：若已在播则跳过（跨场景续播）。 */
  public start(): void {
    if (running) return;
    running = true;
    // 若调用时页面就在后台（例如从后台恢复场景），不要立刻出声，
    // 等 visibilitychange 把它 resume 起来。
    if (typeof document !== 'undefined' && document.hidden) return;
    this.playRandom();
  }

  public stop(): void {
    running = false;
    if (currentSound) {
      currentSound.stop();
      currentSound = null;
    }
  }

  private playRandom(): void {
    if (!running) return;
    // 避免与上首重复
    let idx = Phaser.Math.Between(0, BGM_KEYS.length - 1);
    if (idx === lastIndex) {
      idx = (idx + 1) % BGM_KEYS.length;
    }
    lastIndex = idx;
    if (currentSound) currentSound.stop();
    try {
      const volume = BGM_VOLUME * (getSettings().volume / 100);
      currentSound = this.scene.sound.add(BGM_KEYS[idx], { volume });
      currentSound.once('complete', () => this.playRandom());
      currentSound.play();
    } catch { /* audio 未解锁时静默 */ }
  }
}

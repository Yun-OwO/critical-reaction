/**
 * BGM 随机播放（参考 Chemic adven.js playRandomBgm）：随机选曲避免与上首重复，播完后自动随机下一首。
 *
 * 全游戏共享一份播放状态（模块级单例）：大厅与战斗共用同一池曲目，
 * 场景切换时继续播放而不会叠加/重启；音量跟随设置中的主音量。
 */
import Phaser from 'phaser';
import { getSettings } from '../state/SettingsState';
import { P } from '../../config/params';

const BGM_KEYS = ['bgm-0', 'bgm-1', 'bgm-2', 'bgm-3', 'bgm-4'];
const BGM_VOLUME = P.audio.bgmVolume;

/**
 * 状态面板打开时的 BGM 低通（用户 2026-11-28）。
 *
 * 目标不是「把音乐关小」，而是「把世界推到玻璃后面」：保留旋律与节奏，
 * 只砍掉高频，让面板读数成为听觉前景。所以：
 *   - 截止频率取 1200Hz（人声/镲片退后，贝斯与和声还在）；
 *   - 关闭时回到 20kHz（对 44.1/48kHz 采样率而言等于旁路），不做节点重连，
 *     避免切换瞬间的爆音；
 *   - 渐变 0.5s：开门/关门都有明确的「听感过门」，而不是硬切；
 *     2026-11-28 从 0.8s 压到 0.5s，与面板展开过渡（--cr-d-page 420ms 弹性档）
 *     同一口径，听感过门与视觉展开同时落定。
 */
const LOWPASS_CUTOFF_HZ = P.audio.lowpassCutoffHz;
const LOWPASS_BYPASS_HZ = P.audio.lowpassBypassHz;
const LOWPASS_Q = P.audio.lowpassQ;
const LOWPASS_RAMP_SEC = P.audio.lowpassRampSec;

let currentSound: Phaser.Sound.BaseSound | null = null;
let running = false;
let lastIndex = -1;
/** 当前曲目专属的低通节点；换曲/停止时必须随之重建/断开。 */
let lowPassFilter: BiquadFilterNode | null = null;
/** 面板是否处于打开状态；换曲时用它把新节点直接设到正确频率。 */
let lowPassActive = false;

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

/**
 * 把当前曲目的末级节点改接到 BGM 专属低通，再回主输出。
 *
 * Phaser WebAudioSound 的节点图（v4 源码 src/sound/webaudio/WebAudioSound.js）：
 *   source → muteNode → volumeNode → spatialNode → pannerNode → manager.destination
 * 低通必须插在**本曲的末级节点**与 destination 之间，不能改 manager.destination——
 * 那会把战斗音效一起闷掉。pannerNode 通常存在；个别环境没有 StereoPanner，
 * 就退到 spatialNode / volumeNode，仍只影响这一条 BGM。
 *
 * 非 WebAudio（HTML5Audio 兜底）没有节点图，静默跳过：音乐照播，只是没有低通。
 */
function attachLowPass(): void {
  const sound = currentSound as Phaser.Sound.WebAudioSound | null;
  const manager = sound?.manager as Phaser.Sound.WebAudioSoundManager | undefined;
  if (!sound || !manager || !manager.context || !manager.destination) return;
  const finalNode = sound.pannerNode ?? sound.spatialNode ?? sound.volumeNode;
  if (!finalNode) return;
  const filter = manager.context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = lowPassActive ? LOWPASS_CUTOFF_HZ : LOWPASS_BYPASS_HZ;
  filter.Q.value = LOWPASS_Q;
  // 只断开本曲末级节点的既有连线；它此前只接 manager.destination。
  finalNode.disconnect();
  finalNode.connect(filter);
  filter.connect(manager.destination);
  lowPassFilter = filter;
}

/** 断开当前曲目的低通节点（换曲/停止/重开时调用，避免节点泄漏）。 */
function disposeLowPass(): void {
  if (!lowPassFilter) return;
  try { lowPassFilter.disconnect(); } catch { /* 已随上下文销毁 */ }
  lowPassFilter = null;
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
    lowPassActive = false;
    disposeLowPass();
    if (currentSound) {
      currentSound.stop();
      currentSound = null;
    }
  }

  /**
   * 开关 BGM 低通（状态面板打开/关闭）。
   *
   * 面板是暂停场景的 DOM 浮层，但 BGM 不随场景暂停——它继续播，所以可以
   * 在播放中途平滑改变滤波器频率，不需要停/起音乐。
   * 节点图不可用（HTML5Audio 兜底、音频未解锁、当前无曲目）时只记住状态，
   * 下一首 attachLowPass 时再按 lowPassActive 落位。
   */
  public setLowPass(enabled: boolean): void {
    lowPassActive = enabled;
    const filter = lowPassFilter;
    if (!filter) return;
    const ctx = filter.context;
    const now = ctx.currentTime;
    const target = enabled ? LOWPASS_CUTOFF_HZ : LOWPASS_BYPASS_HZ;
    filter.frequency.cancelScheduledValues(now);
    filter.frequency.setValueAtTime(filter.frequency.value, now);
    filter.frequency.linearRampToValueAtTime(target, now + LOWPASS_RAMP_SEC);
  }

  private playRandom(): void {
    if (!running) return;
    // 避免与上首重复
    let idx = Phaser.Math.Between(0, BGM_KEYS.length - 1);
    if (idx === lastIndex) {
      idx = (idx + 1) % BGM_KEYS.length;
    }
    lastIndex = idx;
    disposeLowPass();
    if (currentSound) currentSound.stop();
    try {
      const volume = BGM_VOLUME * (getSettings().volume / 100);
      currentSound = this.scene.sound.add(BGM_KEYS[idx], { volume });
      currentSound.once('complete', () => this.playRandom());
      currentSound.play();
      attachLowPass();
    } catch { /* audio 未解锁时静默 */ }
  }
}

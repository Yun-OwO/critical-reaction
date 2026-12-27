import Phaser from 'phaser';
import { gameState } from '../state/GameState';
import { profileState, saveProfile } from '../state/ProfileState';
import { on } from '../events/EventBus';
import { isTouchDevice } from '../ui/uiScale';
import { hudPlacement } from '../visual/hudSpace';
import { findSceneStep } from './tutorialProgress';

/**
 * 新手引导（首次进入游戏后逐步骤解锁，完成/跳过后永久关闭）。
 *
 * 设计原则（商业级引导的三个硬指标）：
 * 1. 不打断：全程可正常操作，提示条常驻顶部但不拦截输入；
 * 2. 可恢复：步骤进度跨场景/跨死亡保留（模块级），完成状态跨会话持久化（profile）；
 * 3. 有指向：触屏端用脉动光环圈出对应按钮/区域，桌面端以键位文案引导。
 *
 * 两段式：大厅段（武器架/染色台/装备库）→ 战斗段（攻击/电子/模式/特殊/面板/撤离）。
 * 移动端提示条按可读性放大字号（设计稿 1:1 在手机上太小，实测反馈 v0.2）。
 */

type TutorialWhere = 'lobby' | 'battle';
type StationKind = 'weapon' | 'dye' | 'gear';

interface TutorialStep {
  id: string;
  where: TutorialWhere;
  title: string;
  descTouch: string;
  descDesktop: string;
  highlight: 'attack' | 'mode' | 'status' | 'core' | 'world-extract' | null;
  /** 大厅站点步骤的完成条件键 */
  station?: StationKind;
}

const STEPS: TutorialStep[] = [
  {
    id: 'weapon', where: 'lobby', title: '武器架 · 输出核心',
    descTouch: '按 E 升级武器 / 切换形态，等级贯穿整局',
    descDesktop: '按 E 升级武器 / 切换形态，等级贯穿整局',
    highlight: null, station: 'weapon'
  },
  {
    id: 'dye', where: 'lobby', title: '染色台 · 光谱属性',
    descTouch: '按 E 换主染料：克制敌人光谱弱点',
    descDesktop: '按 E 换主染料：克制敌人光谱弱点',
    highlight: null, station: 'dye'
  },
  {
    id: 'gear', where: 'lobby', title: '装备库 · 搜打撤核心',
    descTouch: '按 E 买装备：撤离带回，死亡丢失',
    descDesktop: '按 E 买装备：撤离带回，死亡丢失',
    highlight: null, station: 'gear'
  },
  {
    id: 'attack', where: 'battle', title: '基础攻击',
    descTouch: '点「攻」攻击，连点持续输出',
    descDesktop: '点击 / 空格攻击，按住连击',
    highlight: 'attack'
  },
  {
    id: 'electron', where: 'battle', title: '收集自由电子',
    descTouch: '走近拾取敌人掉落的电子——环绕你的卫星就是弹药',
    descDesktop: '走近拾取敌人掉落的电子——环绕你的卫星就是弹药',
    highlight: 'core'
  },
  {
    id: 'mode', where: 'battle', title: '氧化 / 还原',
    descTouch: '点「R」切换：氧化抢血 / 还原控温',
    descDesktop: '按 R 切换：氧化抢血 / 还原控温',
    highlight: 'mode'
  },
  {
    id: 'special', where: 'battle', title: '特殊攻击',
    descTouch: '有电子时长按「攻」蓄力，松开释放强化一击',
    descDesktop: '有电子时按住攻击蓄力，松开释放强化一击',
    highlight: 'attack'
  },
  {
    id: 'status', where: 'battle', title: '状态面板',
    descTouch: '点「☰」查看祝福 / 装备 / 属性（暂停）',
    descDesktop: '按 TAB 查看祝福 / 装备 / 属性（暂停）',
    highlight: 'status'
  },
  {
    id: 'extract', where: 'battle', title: '撤离结算',
    descTouch: '清房后到撤离点长按 E 撤离；死亡丢失一切',
    descDesktop: '清房后到撤离点长按 E 撤离；死亡丢失一切',
    highlight: 'world-extract'
  }
];

/** 跨场景/跨死亡的步骤进度（模块级：随页面刷新重置，随 profile 完成标记永久关闭）。 */
let resumeStepIndex = 0;

/**
 * 供测试把续接进度复位（等价于页面刷新）。
 *
 * 原先测试靠 `vi.resetModules()` + 动态 import 拿干净状态，但那会让**每个用例**重新
 * 求值一遍 Phaser 依赖图：单跑 12s，全量并发下顶爆钩子超时，长期以 flaky 的形式
 * 掩盖真实回归。有了这个显式入口，测试只需静态 import 一次、逐用例复位状态。
 */
export function resetTutorialResume(): void {
  resumeStepIndex = 0;
}

interface Unlisten {
  (): void;
}

export class TutorialController {
  private scene: Phaser.Scene;
  private sceneKind: TutorialWhere;
  private container: Phaser.GameObjects.Container | null = null;
  private titleText: Phaser.GameObjects.Text | null = null;
  private counterText: Phaser.GameObjects.Text | null = null;
  private bannerBg: Phaser.GameObjects.Rectangle | null = null;
  private skipBtn: Phaser.GameObjects.Text | null = null;
  private hudRing: Phaser.GameObjects.Arc | null = null;
  private worldRing: Phaser.GameObjects.Arc | null = null;
  private unlisten: Unlisten[] = [];
  private stepIndex = resumeStepIndex;
  private finished = false;
  private isTouch: boolean;
  // 条件计数（战斗段）
  private moveDistance = 0;
  private attackHits = 0;
  private modeSwitches = 0;
  private specialFired = false;
  private statusOpened = false;
  // 条件计数（大厅段）
  private stations = new Set<StationKind>();
  private lastPos: { x: number; y: number } | null = null;
  private stepShownAt = 0;

  public constructor(scene: Phaser.Scene, sceneKind: TutorialWhere) {
    this.scene = scene;
    this.sceneKind = sceneKind;
    this.isTouch = isTouchDevice();
  }

  public start(): void {
    if (profileState.tutorialDone || this.finished) return;
    // 跳过不属于当前场景的步骤（大厅段在战斗里自动略过，反之亦然）。
    // 无适用步骤时返回 null：死亡回大厅常见于战斗段中途，不能把剩余进度算完并
    // 永久关闭教程——只有正常完成/跳过路径才可 complete()。
    const index = findSceneStep(STEPS, this.stepIndex, this.sceneKind);
    if (index === null) return;
    this.stepIndex = index;
    resumeStepIndex = index;
    this.buildUi();
    this.registerEvents();
    this.showStep(index);
  }

  /* ── UI ── */

  private buildUi(): void {
    const W = this.scale_width();
    const H = this.scale_height();
    const s = Math.max(0.75, Math.min(1, W / 1920));
    // 移动端可读性放大：实测反馈 v0.2——设计稿 1:1 字号在手机上太小
    const touch = this.isTouch ? 1.35 : 1;
    this.container = this.scene.add.container(W / 2, 0).setScrollFactor(0).setDepth(9500);

    // 单行提示带（用户 2026-11-28：地图上文字太多破坏沉浸感）：
    // 原先是「标题 + 两行说明 + 九颗进度点 + 计数」的 92~118px 面板，压住屏幕上方
    // 近五分之一；现在标题与操作说明合成一条，高度按文字自适应，进度点整行删除。
    const panelW = Math.min((this.isTouch ? 900 : 860) * s * touch, W - 24);
    const panelH = (this.isTouch ? 64 : 54) * s;
    this.bannerBg = this.scene.add.rectangle(0, 20 * s, panelW, panelH, 0x06121e, 0.72)
      .setStrokeStyle(1.5, 0x67e8f9, 0.42)
      .setOrigin(0.5, 0);
    this.titleText = this.scene.add.text(0, (20 + 10) * s, '', {
      color: '#67E8F9', fontFamily: 'monospace', fontSize: `${Math.round(15 * s * touch)}px`,
      align: 'center', wordWrap: { width: panelW - 44 * s }
    }).setOrigin(0.5, 0);
    this.counterText = this.scene.add.text(panelW / 2 - 16 * s, (20 + 8) * s, '', {
      color: '#5C8FA3', fontFamily: 'monospace', fontSize: `${Math.round(11 * s * touch)}px`
    }).setOrigin(1, 0);
    this.container.add([this.bannerBg, this.titleText, this.counterText]);

    // 位置同样要补偿场景相机缩放：大厅相机 ≈1.22 倍，直接写 W-24/H-30 会被
    // 放大到画面外（用户 m05393：右下角提示被裁切）。战斗场景 zoom≈1，结果不变。
    const skipHud = hudPlacement(this.scene, W - 24 * s, H - 30 * s);
    this.skipBtn = this.scene.add.text(skipHud.x, skipHud.y, this.isTouch ? '跳过教程 ×' : '跳过教程 (Esc)', {
      color: '#7FA3B0', fontFamily: 'monospace', fontSize: `${Math.round(13 * s * touch)}px`
    }).setOrigin(1, 1).setScale(skipHud.scale).setScrollFactor(0).setDepth(9500)
      .setInteractive({ useHandCursor: true })
      .on('pointerdown', () => this.complete(true));
    this.hudRing = this.scene.add.circle(0, 0, 60, 0x67e8f9, 0)
      .setScrollFactor(0).setDepth(9499).setStrokeStyle(3, 0x67e8f9, 0.9).setVisible(false);
    this.worldRing = this.scene.add.circle(0, 0, 130, 0xfde047, 0)
      .setDepth(8).setStrokeStyle(4, 0xfde047, 0.9).setVisible(false);
  }

  private scale_width(): number { return this.scene.scale.width; }
  private scale_height(): number { return this.scene.scale.height; }

  private showStep(index: number): void {
    this.stepIndex = index;
    resumeStepIndex = index;
    if (index >= STEPS.length) {
      this.complete();
      return;
    }
    const step = STEPS[index];
    const touch = this.isTouch;
    this.titleText?.setText(`◆ ${step.title} · ${touch ? step.descTouch : step.descDesktop}`);
    this.counterText?.setText(`${index + 1}/${STEPS.length}`);
    // 背景高度跟着实际行数走：一行是窄带，窄屏折两行也不会压字。
    if (this.bannerBg && this.titleText) {
      const s = Math.max(0.75, Math.min(1, this.scale_width() / 1920));
      this.bannerBg.setSize(this.bannerBg.width, this.titleText.height + 18 * s);
    }
    this.stepShownAt = this.scene.time.now;
    if (this.container) {
      this.container.setAlpha(0.0);
      this.scene.tweens.add({ targets: this.container, alpha: 1, duration: 260, ease: 'Cubic.out' });
    }
    this.updateHighlight();
  }

  private completeStep(): void {
    (this.scene as unknown as { playTone?(freq: number, dur: number, type?: OscillatorType, vol?: number): void })
      .playTone?.(660, 0.08, 'sine', 0.05);
    this.showStep(this.stepIndex + 1);
  }

  private complete(skipped = false): void {
    if (this.finished) return;
    this.finished = true;
    resumeStepIndex = 0;
    profileState.tutorialDone = true;
    void saveProfile();
    this.unlisten.forEach((off) => off());
    this.unlisten = [];
    this.skipBtn?.destroy();
    this.hudRing?.setVisible(false);
    this.worldRing?.setVisible(false);
    if (this.container) {
      this.scene.tweens.add({
        targets: this.container,
        alpha: 0,
        duration: 700,
        delay: skipped ? 0 : 1200,
        onComplete: () => {
          this.container?.destroy(true);
          this.container = null;
        }
      });
      this.titleText?.setText(skipped ? '教程已跳过' : '◆ 训练完成 · 实验记录已保存');
      this.counterText?.setText('');
    }
  }

  /* ── 事件与条件 ── */

  private registerEvents(): void {
    this.unlisten.push(
      on('special', (payload) => {
        if ((payload as { phase?: string }).phase === 'fire') this.specialFired = true;
      }),
      on('extraction', () => {
        if (!this.finished && this.stepIndex >= 0) this.complete();
      })
    );
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') this.complete(true);
    };
    window.addEventListener('keydown', onKey);
    this.unlisten.push(() => window.removeEventListener('keydown', onKey));
  }

  /** 外部通知入口：对敌命中（GameScene.applyFeedback 调用）。 */
  public notifyAttackHit(): void {
    this.attackHits += 1;
  }

  public notifyModeSwitched(): void {
    this.modeSwitches += 1;
  }

  public notifyStatusPanel(): void {
    this.statusOpened = true;
  }

  /** 大厅站点访问（LobbyScene.interact 调用）。 */
  public notifyStation(kind: StationKind): void {
    this.stations.add(kind);
  }

  /** 每帧驱动：轮询型条件 + 完成判定 + 高亮定位。 */
  public update(dt: number): void {
    if (this.finished || this.container == null) return;
    if (this.sceneKind === 'battle') {
      const player = (this.scene as unknown as { player?: Phaser.GameObjects.Image }).player;
      if (player) {
        if (this.lastPos) {
          this.moveDistance += Phaser.Math.Distance.Between(this.lastPos.x, this.lastPos.y, player.x, player.y);
        }
        this.lastPos = { x: player.x, y: player.y };
      }
    }
    this.updateHighlight();
    const step = STEPS[this.stepIndex];
    if (!step) return;
    // 步骤最小停留 600ms，防止上一操作的余波直接跳步
    if (this.scene.time.now - this.stepShownAt < 600) return;
    let done = false;
    switch (step.id) {
      case 'weapon': done = this.stations.has('weapon'); break;
      case 'dye': done = this.stations.has('dye'); break;
      case 'gear': done = this.stations.has('gear'); break;
      case 'attack': done = this.attackHits >= 3; break;
      case 'electron': done = gameState.freeElectrons >= 1; break;
      case 'mode': done = this.modeSwitches >= 1; break;
      case 'special': done = this.specialFired; break;
      case 'status': done = this.statusOpened; break;
      case 'extract': done = false; break; // 由 extraction 事件直接 complete
    }
    if (done) this.completeStep();
  }

  /** 高亮定位：HUD 目标读触摸控件布局，世界目标（撤离点）挂世界坐标。 */
  private updateHighlight(): void {
    if (this.finished || this.hudRing == null || this.worldRing == null) return;
    const step = STEPS[this.stepIndex];
    if (!step || !step.highlight) {
      this.hudRing.setVisible(false);
      this.worldRing.setVisible(false);
      return;
    }
    const t = this.scene.time.now * 0.004;
    const pulse = 0.55 + 0.4 * Math.sin(t);
    if (step.highlight === 'world-extract') {
      this.hudRing.setVisible(false);
      const zone = (this.scene as unknown as { extractZone?: Phaser.GameObjects.Rectangle }).extractZone;
      if (!zone) {
        this.worldRing.setVisible(false);
        return;
      }
      this.worldRing.setVisible(true).setPosition(zone.x, zone.y);
      this.worldRing.setStrokeStyle(4, 0xfde047, pulse);
      this.worldRing.setScale(1 + 0.12 * Math.sin(t));
      return;
    }
    this.worldRing.setVisible(false);
    if (!this.isTouch) {
      this.hudRing.setVisible(false);
      return; // 桌面端以键位文案引导，不画控件光环
    }
    const layout = (this.scene.scene.get('UIScene') as unknown as {
      getControlLayout?: () => { attackX: number; attackY: number; attackR: number; modeX: number; modeY: number; smallR: number; statusX: number; statusY: number } | null;
    }).getControlLayout?.();
    if (!layout) {
      this.hudRing.setVisible(false);
      return;
    }
    let x = 0;
    let y = 0;
    let r = 60;
    if (step.highlight === 'attack') {
      x = layout.attackX; y = layout.attackY; r = layout.attackR + 10;
    } else if (step.highlight === 'mode') {
      x = layout.modeX; y = layout.modeY; r = layout.smallR + 10;
    } else if (step.highlight === 'status') {
      x = layout.statusX; y = layout.statusY; r = layout.smallR + 10;
    } else if (step.highlight === 'core') {
      x = 120 * this.scale_width() / 1920;
      y = this.scale_height() - 150 * this.scale_width() / 1920;
      r = 64;
    }
    this.hudRing.setVisible(true).setPosition(x, y).setRadius(r);
    this.hudRing.setStrokeStyle(3, 0x67e8f9, pulse);
  }

  public destroy(): void {
    this.unlisten.forEach((off) => off());
    this.unlisten = [];
    this.container?.destroy(true);
    this.container = null;
    this.skipBtn?.destroy();
    this.hudRing?.destroy();
    this.worldRing?.destroy();
  }
}

/** container 兜底添加（container 在 buildUi 中已保证非空）。 */
function container_add(container: Phaser.GameObjects.Container | null, obj: Phaser.GameObjects.GameObject): void {
  container?.add(obj);
}

import Phaser from 'phaser';
import { gameState } from '../state/GameState';
import { profileState, saveProfile } from '../state/ProfileState';
import { on } from '../events/EventBus';
import { isTouchDevice } from '../ui/uiScale';
import { TutorialView } from '../../ui/TutorialView';
import { findSceneStep } from './tutorialProgress';

/**
 * 新手引导（首次进入游戏后逐步骤解锁，完成/跳过后永久关闭）。
 *
 * 设计原则（商业级引导的三个硬指标）：
 * 1. 不打断：默认紧凑摘要，详情可展开；空白区域不拦截输入；
 * 2. 可恢复：步骤进度跨场景/跨死亡保留（模块级），完成状态跨会话持久化（profile）；
 * 3. 有指向：触屏端用脉动光环圈出对应按钮/区域，桌面端以键位文案引导。
 *
 * 两段式：大厅段（武器架/染色台/装备库）→ 战斗段（攻击/电子/模式/特殊/面板/撤离）。
 * 文字由 DOM 使用 CSS 字号排版，不经过世界相机滤镜 / FIT 缩放。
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
    descTouch: '走到武器架按 E：可升级武器、切换形态，武器等级贯穿整局',
    descDesktop: '走到武器架按 E：可升级武器、切换形态，武器等级贯穿整局',
    highlight: null, station: 'weapon'
  },
  {
    id: 'dye', where: 'lobby', title: '染色台 · 光谱属性',
    descTouch: '走到染色台按 E：主染料决定攻击属性，敌人有光谱弱点，克制伤害更高',
    descDesktop: '走到染色台按 E：主染料决定攻击属性，敌人有光谱弱点，克制伤害更高',
    highlight: null, station: 'dye'
  },
  {
    id: 'gear', where: 'lobby', title: '装备库 · 搜打撤核心',
    descTouch: '走到装备库按 E：用样本买装备→携带出击→撤离带回/死亡丢失，死了会肉疼',
    descDesktop: '走到装备库按 E：用样本买装备→携带出击→撤离带回/死亡丢失，死了会肉疼',
    highlight: null, station: 'gear'
  },
  {
    id: 'attack', where: 'battle', title: '基础攻击',
    descTouch: '靠近敌人，点击「攻」按钮发起攻击，连点可持续输出',
    descDesktop: '靠近敌人，点击 鼠标左键 / 空格 发起攻击，按住可连击',
    highlight: 'attack'
  },
  {
    id: 'electron', where: 'battle', title: '收集自由电子',
    descTouch: '击败敌人会掉落发光电子，走近拾取——环绕在角色旁的卫星就是你的弹药',
    descDesktop: '击败敌人会掉落发光电子，走近拾取——环绕在角色旁的卫星就是你的弹药',
    highlight: 'core'
  },
  {
    id: 'mode', where: 'battle', title: '氧化 / 还原',
    descTouch: '点「R」切换攻击模式：氧化=夺取电子打伤害，还原=注入电子降温护盾',
    descDesktop: '按 R 切换攻击模式：氧化=夺取电子打伤害，还原=注入电子降温护盾',
    highlight: 'mode'
  },
  {
    id: 'special', where: 'battle', title: '特殊攻击',
    descTouch: '有自由电子时，长按「攻」蓄力后松开：消耗全部电子释放强化一击',
    descDesktop: '有自由电子时，按住攻击蓄力后松开：消耗全部电子释放强化一击',
    highlight: 'attack'
  },
  {
    id: 'status', where: 'battle', title: '状态面板',
    descTouch: '点「☰」查看祝福 / 装备 / 属性一览（打开时游戏暂停）',
    descDesktop: '按 TAB 查看祝福 / 装备 / 属性一览（打开时游戏暂停）',
    highlight: 'status'
  },
  {
    id: 'extract', where: 'battle', title: '撤离结算',
    descTouch: '清空房间后走到发光的撤离点，长按 E 带走样本——死亡会丢失一切！',
    descDesktop: '清空房间后走到发光的撤离点，长按 E 带走样本——死亡会丢失一切！',
    highlight: 'world-extract'
  }
];

/** 跨场景/跨死亡的步骤进度（模块级：随页面刷新重置，随 profile 完成标记永久关闭）。 */
let resumeStepIndex = 0;

interface Unlisten {
  (): void;
}

export class TutorialController {
  private scene: Phaser.Scene;
  private sceneKind: TutorialWhere;
  private view: TutorialView | null = null;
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
    const next = findSceneStep(STEPS, this.stepIndex, this.sceneKind);
    if (next === null) return;
    this.stepIndex = next;
    resumeStepIndex = next;
    this.buildUi();
    this.registerEvents();
    this.showStep(this.stepIndex);
  }

  /* ── UI ── */

  private buildUi(): void {
    this.view = new TutorialView(() => this.complete(true));
    this.hudRing = this.scene.add.circle(0, 0, 60, 0x67e8f9, 0)
      .setScrollFactor(0).setDepth(9499).setStrokeStyle(3, 0x67e8f9, 0.9).setVisible(false);
    this.worldRing = this.scene.add.circle(0, 0, 130, 0xfde047, 0)
      .setDepth(8).setStrokeStyle(4, 0xfde047, 0.9).setVisible(false);
  }


  private showStep(index: number): void {
    this.stepIndex = index;
    resumeStepIndex = index;
    if (index >= STEPS.length) {
      this.complete();
      return;
    }
    const step = STEPS[index];
    if (step.where !== this.sceneKind) {
      // 下一阶段留给对应场景；当前场景不画别处的按钮高亮。
      this.view?.destroy(); this.view = null;
      this.hudRing?.setVisible(false); this.worldRing?.setVisible(false);
      return;
    }
    const touch = this.isTouch;
    this.view?.update(step.title, touch ? step.descTouch : step.descDesktop, `${index + 1}/${STEPS.length}`);
    this.stepShownAt = this.scene.time.now;
    this.updateHighlight();
  }

  private completeStep(): void {
    (this.scene as unknown as { playTone?(freq: number, dur: number, type?: OscillatorType, vol?: number): void })
      .playTone?.(660, 0.08, 'sine', 0.05);
    this.showStep(this.stepIndex + 1);
  }

  private complete(_skipped = false): void {
    if (this.finished) return;
    this.finished = true;
    resumeStepIndex = 0;
    profileState.tutorialDone = true;
    void saveProfile();
    this.unlisten.forEach((off) => off());
    this.unlisten = [];
    this.view?.destroy();
    this.view = null;
    this.hudRing?.setVisible(false);
    this.worldRing?.setVisible(false);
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
      if (document.querySelector('.ui-panel:not([hidden]), #status-overlay.show, #event-overlay.show, #upgrade-overlay.show')) return;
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
    if (this.finished || this.view == null) return;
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
      getControlLayout?: () => { attackX: number; attackY: number; btnAttackR: number; modeX: number; modeY: number; btnSmallR: number; statusX: number; statusY: number } | null;
    }).getControlLayout?.();
    if (!layout) {
      this.hudRing.setVisible(false);
      return;
    }
    let x = 0;
    let y = 0;
    let r = 60;
    if (step.highlight === 'attack') {
      x = layout.attackX; y = layout.attackY; r = layout.btnAttackR + 10;
    } else if (step.highlight === 'mode') {
      x = layout.modeX; y = layout.modeY; r = layout.btnSmallR + 10;
    } else if (step.highlight === 'status') {
      x = layout.statusX; y = layout.statusY; r = layout.btnSmallR + 10;
    } else if (step.highlight === 'core') {
      // 自由电子已迁移为 DOM 读数，不再按旧左下坐标画错误指示环。
      this.hudRing.setVisible(false);
      return;
    }
    this.hudRing.setVisible(true).setPosition(x, y).setRadius(r);
    this.hudRing.setStrokeStyle(3, 0x67e8f9, pulse);
  }

  public destroy(): void {
    this.unlisten.forEach((off) => off());
    this.unlisten = [];
    this.view?.destroy();
    this.view = null;
    this.hudRing?.destroy();
    this.worldRing?.destroy();
  }
}

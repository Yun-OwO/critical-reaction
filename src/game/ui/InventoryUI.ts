import Phaser from 'phaser';
import { gameState } from '../state/GameState';
import { profileState } from '../state/ProfileState';
import { getGear, GEAR_SLOTS, GEAR_SLOT_META, type GearDef, type GearSlot } from '../data/gear';
import { HUD_FONT } from '../visual/bitmapFont';
import { iconTextureKey } from '../visual/IconBaker';
import { resolveIconName } from '../visual/iconPaths';
import { describeLoad } from '../combat/load';

/**
 * 游戏式背包界面（用户 2026-10-25 指令：替代 HTML 装备库面板）。
 *
 * ## 布局（其他游戏通用范式，方便玩家迁移学习成本）
 *
 * ┌──────────────────────────────────────────────┐
 * │  [左：人物区]                [右：携带物品区]   │
 * │   勾线人形剪影                物品格 6×N 网格    │
 * │   四周装备槽（4）              底部货币条         │
 * │   槽位下方属性汇总                              │
 * └──────────────────────────────────────────────┘
 *
 * ## 渲染纪律
 *
 * - **Phaser 全渲染**（无 DOM）：随 FramePacer 步进，无 HTML 动画卡顿问题；
 * - 位图字体（hud-mono）显示数字；中文名走 Text（一次布局多次渲染，
 *   打开面板时创建、关闭时销毁，不常驻）；
 * - 勾线风格：深底(α0.85) + 1.5px 态色描边 + 八边形稀有度芯片（与 HTML
 *   面板的 card-rarity 同构）；低透明填充表达选中/悬停。
 *
 * ## 数据流
 *
 * 只读展示 + 轻交互（槽位点击 = 卸下/穿回）。穿/卸直接改
 * `profileState.loadout` 与 `warehouse`（等价 HTML 面板的行为），
 * 效果聚合在存档/进局时由现有管线读取，不在此重复计算。
 */
/** 一条状态读数：图标 + 数值（用户 2026-10-25：纯图标+值避免文字重叠）。 */
export interface InventoryStat {
  /** IconBaker 图标名（iconPaths.ts 的键）。 */
  icon: string;
  /** 数值/短语（如 `1 / 5`、`×1.33`、`20° 稳定`）。 */
  value: string;
}

/** 状态面板的快照数据（GameScene 每次 open 时传入，避免反向依赖场景内部）。 */
export interface InventorySnapshot {
  /** 图标+数值读数（3 列网格渲染）。 */
  stats: InventoryStat[];
  /** 祝福（名称 + 等级）。 */
  boons: Array<{ name: string; level: number; icon?: string }>;
  /** 当前武器描述。 */
  weapon: string;
  /** 温度读数。 */
  temperature: string;
}

export class InventoryUI {
  private readonly scene: Phaser.Scene;
  private container: Phaser.GameObjects.Container | null = null;
  /** 打开时选中的槽位（null = 无）。 */
  private selected: GearSlot | null = null;
  /** 右区当前选中的物品（详情行显示名称与效果）。 */
  private selectedDef: import('../data/gear').GearDef | null = null;
  private itemGridY = 0;
  private readonly W = 1000;
  private readonly H = 660;
  private snapshot: InventorySnapshot | null = null;
  /**
   * 关闭请求回调：遮罩点击等「UI 内部发起的关闭」必须通知宿主
   * （GameScene.closeStatusPanel 恢复场景 + 清 statusPanelOpen）——
   * 否则 UI 自己销毁了，宿主还停在 pause 状态 = 游戏卡死（真机踩过）。
   */
  public onCloseRequest: (() => void) | null = null;

  public constructor(scene: Phaser.Scene) {
    // 渲染挂在 UIScene（scene.pause(GameScene) 会连渲染一起停，容器会消失）；
    // 相机尺寸也从 UIScene 取
    const ui = scene.scene.get('UIScene');
    this.scene = ui && ui.sys.isActive() ? ui : scene;
  }

  /** 带快照打开（状态面板语义：打开即暂停，由调用方 pause/resume）。 */
  public openWith(snapshot: InventorySnapshot): void {
    this.snapshot = snapshot;
    this.open();
  }

  public get isOpen(): boolean {
    return this.container !== null;
  }

  public open(): void {
    if (this.container) return;
    this.build();
    // 与 TAB 状态面板同语义：打开即暂停战斗（GameScene 调用方负责 pause/resume）
  }

  public close(): void {
    if (this.container) {
      this.container.destroy();
      this.container = null;
    }
  }

  /** 点外面/ESC 关闭（GameScene 调用）。 */
  public toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  // ── 构建 ────────────────────────────────────────────────────────────────

  private build(): void {
    const s = this.scene;
    const cx = s.cameras.main.width / 2;
    const cy = s.cameras.main.height / 2;
    const uiScale = (s as unknown as { uiScale?: number }).uiScale ?? 1;
    const fs = (s as unknown as { fs?: number }).fs ?? 1;
    const scale = Phaser.Math.Clamp(uiScale, 0.8, 1.25);
    const W = this.W * scale;
    const H = this.H * scale;
    const c = s.add.container(cx, cy).setDepth(2000);
    this.container = c;

    // 背景遮罩（点击关闭）
    const mask = s.add.rectangle(0, 0, s.cameras.main.width * 2, s.cameras.main.height * 2, 0x020810, 0.55)
      .setInteractive(new Phaser.Geom.Rectangle(0, 0, s.cameras.main.width * 2, s.cameras.main.height * 2), Phaser.Geom.Rectangle.Contains)
      .on('pointerdown', () => {
        // 通知宿主走完整关闭链（恢复场景），UI 销毁由宿主的 closeStatusPanel 完成
        this.onCloseRequest?.();
      });
    c.add(mask);

    // 面板底：勾线风格（深底 + 态色描边 + 角切装饰）
    const panel = s.add.rectangle(0, 0, W, H, 0x06111d, 0.96)
      .setStrokeStyle(1.5, 0x3d7ea6, 1);
    c.add(panel);
    // 角标（四角短勾线）
    const corner = (x: number, y: number, dx: number, dy: number): void => {
      const g = s.add.graphics();
      g.lineStyle(2, 0x67e8f9, 0.8);
      g.beginPath();
      g.moveTo(x + dx * 22, y); g.lineTo(x, y); g.lineTo(x, y + dy * 22);
      g.strokePath();
      c.add(g);
    };
    corner(-W / 2, -H / 2, 1, 1);
    corner(W / 2, -H / 2, -1, 1);
    corner(-W / 2, H / 2, 1, -1);
    corner(W / 2, H / 2, -1, -1);

    const title = s.add.text(0, -H / 2 + 30 * scale, '装备背包', {
      color: '#9FE8F5', fontFamily: 'monospace', fontSize: `${Math.round(24 * fs)}px`, fontStyle: 'bold'
    }).setOrigin(0.5);
    c.add(title);

    // 中缝分隔线
    const midX = -30 * scale;
    const divider = s.add.rectangle(midX, 10, 1, H - 130 * scale, 0x3d7ea6, 0.35);
    c.add(divider);

    // ── 左：人物区 ──
    this.buildCharacterPanel(c, midX, W, H, scale, fs);

    // ── 右：携带物品 ──
    this.buildItemsPanel(c, midX, W, H, scale, fs);

    // 底部提示
    const hint = s.add.text(0, H / 2 - 22 * scale, '点装备槽卸下 · 点物品穿上 · 点遮罩关闭', {
      color: '#5C8FA6', fontFamily: 'monospace', fontSize: `${Math.round(12 * fs)}px`
    }).setOrigin(0.5);
    c.add(hint);
  }

  /** 左：玩家角色实机展示 + 四装备槽 + 属性汇总（2026-10-25 用户指令：角色与平时一致，不用火柴人）。 */
  private buildCharacterPanel(c: Phaser.GameObjects.Container, midX: number, _W: number, H: number, scale: number, fs: number): void {
    const s = this.scene;
    const lx = midX - 185 * scale;

    // 玩家角色：与平时控制的显示完全一致（hydrogen-core 纹理 + 同尺寸）
    const charY = -H / 2 + 150 * scale;
    const charSize = 92 * scale;
    c.add(s.add.image(lx, charY, 'hydrogen-core').setDisplaySize(charSize, charSize));

    // 装备槽 2×2 分列角色左右（间距按槽尺寸+标签预留，杜绝互相重叠）
    const slotDefs: Array<{ slot: GearSlot; x: number; y: number }> = [
      { slot: 'armor', x: lx - 78 * scale, y: charY - 34 * scale },
      { slot: 'core', x: lx + 78 * scale, y: charY - 34 * scale },
      { slot: 'bag', x: lx - 78 * scale, y: charY + 62 * scale },
      { slot: 'boots', x: lx + 78 * scale, y: charY + 62 * scale }
    ];
    const slotSize = 52 * scale;
    for (const def of slotDefs) {
      c.add(this.buildSlot(def.slot, def.x, def.y, slotSize, fs));
    }

    // 属性汇总：行距跟随**字号**（fs），与字号同源才不会重叠（此前行距用
    // scale、字号用 fs，移动端 fs > scale 时必然叠字——真机踩坑）
    const attrs = this.summarizeAttrs();
    const attrLineH = Math.max(24 * scale, Math.round(13 * fs) * 1.5);
    const attrY = charY + 62 * scale + slotSize / 2 + 40 * scale;
    const attrLines = [
      `EHP上限 +${attrs.maxEhp}`,
      `伤害 ×${attrs.damageMult.toFixed(2)}`,
      `移速 +${attrs.moveSpeedPct}%`,
      `冲刺CD -${Math.round(attrs.dashCdReduce * 100)}%`,
      `背包 +${attrs.bagCapacity}`
    ];
    attrLines.forEach((line, i) => {
      c.add(s.add.text(lx, attrY + i * attrLineH, line, {
        color: '#9FD8E8', fontFamily: 'monospace', fontSize: `${Math.round(13 * fs)}px`
      }).setOrigin(0.5, 0));
    });
  }

  /** 单个装备槽（勾线框 + 图标或槽位名）。 */
  private buildSlot(slot: GearSlot, x: number, y: number, size: number, fs: number): Phaser.GameObjects.Container {
    const s = this.scene;
    const sc = s.add.container(x, y);
    const equipped = profileState.loadout[slot];
    const def = equipped ? getGear(equipped) : undefined;
    const meta = GEAR_SLOT_META[slot];

    const rarityColor: number = def ? RARITY_COLORS[def.rarity] : 0x3d7ea6;
    const bg = s.add.rectangle(0, 0, size, size, 0x0b1e2d, 0.7)
      .setStrokeStyle(def ? 2 : 1.5, rarityColor, def ? 0.95 : 0.5);
    sc.add(bg);
    // 槽位名（底部小字，未穿时显示）；偏移跟随字号避免叠到槽框
    const label = s.add.text(0, size / 2 + Math.max(9, Math.round(10 * fs) * 0.9), meta.name, {
      color: def ? '#D4E8EE' : '#5C8FA6', fontFamily: 'monospace', fontSize: `${Math.round(10 * fs)}px`
    }).setOrigin(0.5);
    sc.add(label);

    if (def) {
      const iconKey = iconTextureKey(resolveIconName(def.icon));
      if (s.textures.exists(iconKey)) {
        const icon = s.add.image(0, 0, iconKey).setDisplaySize(size * 0.6, size * 0.6).setTint(rarityColor);
        sc.add(icon);
      } else {
        sc.add(s.add.text(0, 0, '◆', { color: `#${rarityColor.toString(16).padStart(6, '0')}`, fontSize: `${Math.round(size * 0.4)}px` }).setOrigin(0.5));
      }
      // 稀有度芯片
      sc.add(s.add.text(0, -size / 2 - 8, RARITY_LABEL[def.rarity], {
        color: `#${rarityColor.toString(16).padStart(6, '0')}`,
        fontFamily: 'monospace', fontSize: `${Math.round(9 * fs)}px`
      }).setOrigin(0.5));
    }

    bg.setInteractive({ useHandCursor: true }).on('pointerdown', () => {
      if (def) this.unequip(slot);
    });
    return sc;
  }

  /** 右：携带物品网格 + 货币条。 */
  private buildItemsPanel(c: Phaser.GameObjects.Container, midX: number, _W: number, H: number, scale: number, fs: number): void {
    const s = this.scene;
    const rx = midX + 210 * scale;
    const top = -H / 2 + 78 * scale;

    c.add(s.add.text(rx - 150 * scale, top - 18 * scale, `携带物品（${gameState.carriedGear.length}/${gameState.bagCapacity}）`, {
      color: '#9FE8F5', fontFamily: 'monospace', fontSize: `${Math.round(14 * fs)}px`
    }));

    // 物品格：4 列网格。格顶与标题的间隙必须跟随**字号**（14×fs 的标题
    // 高于固定偏移时压住首行格——与属性行重叠同源的 fs/scale 错位）
    const cols = 4;
    const cell = 52 * scale;
    const gap = 10 * scale;
    this.itemGridY = top + Math.max(40 * scale, Math.round(14 * fs) * 1.6 + 18 * scale);
    const ids = gameState.carriedGear;
    for (let i = 0; i < Math.max(cols * 2, ids.length); i += 1) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = rx - 150 * scale + col * (cell + gap);
      const y = this.itemGridY + row * (cell + gap);
      const id = ids[i];
      if (id) {
        c.add(this.buildItemCell(getGear(id), x, y, cell));
      } else {
        c.add(s.add.rectangle(x, y, cell, cell, 0x0b1e2d, 0.35)
          .setStrokeStyle(1, 0x3d7ea6, 0.25));
      }
    }

    // 货币条（底部）：样本 / 负载
    const curY = H / 2 - 52 * scale;
    const load = describeLoad(gameState.samples, gameState.bagCapacity);
    c.add(s.add.rectangle(rx, curY, 340 * scale, 34 * scale, 0x0b1e2d, 0.6)
      .setStrokeStyle(1, 0x3d7ea6, 0.5));
    c.add(s.add.bitmapText(rx - 155 * scale, curY, HUD_FONT, `◆ ${gameState.samples}`, 14 * fs).setOrigin(0, 0.5).setTint(0xfde047));
    c.add(s.add.bitmapText(rx + 30 * scale, curY, HUD_FONT, `▲${load.percent}%`, 14 * fs).setOrigin(0, 0.5).setTint(0xd4e8ee));
    c.add(s.add.text(rx - 155 * scale, curY - 16 * scale, '样本（局内）', {
      color: '#5C8FA6', fontFamily: 'monospace', fontSize: `${Math.round(9 * fs)}px`
    }));

    // 选中物品详情行（替代格下名字：名称 + 效果一句话）
    if (this.selectedDef) {
      const dx = rx - 150 * scale;
      const dy = this.itemGridY + 2 * (62 * scale) + 2 * scale;
      c.add(s.add.text(dx, dy, `${this.selectedDef.name} · ${this.selectedDef.desc}`, {
        color: '#D4E8EE', fontFamily: 'monospace', fontSize: `${Math.round(11 * fs)}px`
      }));
    }

    // 状态读数（快照）：**图标+数值**网格（用户 2026-10-25），3 列 × N 行
    const snap = this.snapshot;
    if (snap) {
      const sx = rx - 150 * scale;
      const gridTop = this.itemGridY + 2 * (62 * scale) + 34 * scale;
      const colW = 150 * scale;
      const cellH = 36 * scale;
      snap.stats.forEach((stat, i) => {
        const col = i % 3;
        const row = Math.floor(i / 3);
        const x = sx + col * colW;
        const y = gridTop + row * cellH;
        const iconKey = iconTextureKey(resolveIconName(stat.icon));
        if (s.textures.exists(iconKey)) {
          c.add(s.add.image(x + 11 * scale, y, iconKey).setDisplaySize(20 * scale, 20 * scale).setTint(0x9fd8e8).setOrigin(0, 0.5));
        }
        // 数值走 Text（非位图字体）：hud-mono 在 11px 小字号 + 非 HUD 场景下
        // 渲染异常（真机实测数值空白）；Text 面板期存留无性能顾虑
        c.add(s.add.text(x + 26 * scale, y, stat.value, {
          color: '#D4E8EE', fontFamily: 'monospace', fontSize: `${Math.round(11 * fs)}px`
        }).setOrigin(0, 0.5));
      });
      // 祝福行（网格下方，图标+Lv）
      if (snap.boons.length > 0) {
        const by = gridTop + Math.ceil(snap.stats.length / 3) * cellH + 10 * scale;
        c.add(s.add.text(sx, by, `祝福 ${snap.boons.length}/4`, { color: '#9FE8F5', fontFamily: 'monospace', fontSize: `${Math.round(11 * fs)}px` }));
        snap.boons.forEach((b, i) => {
          const col = i % 4;
          const row = Math.floor(i / 4);
          const bx = sx + col * 88 * scale;
          const byy = by + 20 * scale + row * 30 * scale;
          const bk = iconTextureKey(resolveIconName(b.icon ?? 'vitality'));
          if (s.textures.exists(bk)) {
            c.add(s.add.image(bx + 10 * scale, byy, bk).setDisplaySize(18 * scale, 18 * scale).setTint(0xfde047).setOrigin(0, 0.5));
          }
          c.add(s.add.text(bx + 24 * scale, byy, `L${b.level + 1}`, { color: '#9FD8E8', fontFamily: 'monospace', fontSize: `${Math.round(10 * fs)}px` }).setOrigin(0, 0.5));
        });
      }
    }
  }

  /** 携带物品格：图标 + 稀有度描边；点击 = 穿上（替换同槽位回仓库）。 */
  private buildItemCell(def: GearDef | undefined, x: number, y: number, size: number): Phaser.GameObjects.Container {
    const s = this.scene;
    const sc = s.add.container(x, y);
    if (!def) return sc;
    const rarity = RARITY_COLORS[def.rarity];
    sc.add(s.add.rectangle(0, 0, size, size, 0x0b1e2d, 0.7).setStrokeStyle(1.5, rarity, 0.9));
    const iconKey = iconTextureKey(resolveIconName(def.icon));
    if (s.textures.exists(iconKey)) {
      sc.add(s.add.image(0, 0, iconKey).setDisplaySize(size * 0.62, size * 0.62).setTint(rarity));
    } else {
      sc.add(s.add.text(0, 0, '◆', { color: `#${rarity.toString(16).padStart(6, '0')}`, fontSize: `${Math.round(size * 0.4)}px` }).setOrigin(0.5));
    }
    // 名字不再画在格下（格子间距 62px < 名字宽度，相邻必撞——真机踩坑）；
    // 改为点选后显示在网格下方的详情行
    sc.setInteractive(new Phaser.Geom.Rectangle(0, 0, size, size), Phaser.Geom.Rectangle.Contains)
      .on('pointerdown', () => {
        this.selectedDef = def;
        this.rebuild();
      });
    if (this.selectedDef?.id === def.id) {
      // 选中高亮：内亮框
      sc.add(s.add.rectangle(0, 0, size + 6, size + 6).setStrokeStyle(1.5, 0xffffff, 0.7));
    }
    return sc;
  }

  // ── 交互 ────────────────────────────────────────────────────────────────

  /** 穿上：同槽位已有装备则换回仓库。 */
  private equip(def: GearDef): void {
    const slot = def.slot;
    const current = profileState.loadout[slot];
    if (current === def.id) {
      // 点已穿的 = 卸下
      this.unequip(slot);
      return;
    }
    if (current) {
      profileState.warehouse[current] = (profileState.warehouse[current] ?? 0) + 1;
    }
    profileState.warehouse[def.id] = Math.max(0, (profileState.warehouse[def.id] ?? 1) - 1);
    if (profileState.warehouse[def.id] === 0) delete profileState.warehouse[def.id];
    profileState.loadout[slot] = def.id;
    this.rebuild();
  }

  /** 卸下：回仓库。 */
  private unequip(slot: GearSlot): void {
    const id = profileState.loadout[slot];
    if (!id) return;
    profileState.warehouse[id] = (profileState.warehouse[id] ?? 0) + 1;
    profileState.loadout[slot] = null;
    this.rebuild();
  }

  /** 属性汇总：已穿装备的 effects 相加。 */
  private summarizeAttrs(): { maxEhp: number; damageMult: number; moveSpeedPct: number; dashCdReduce: number; bagCapacity: number } {
    const out = { maxEhp: 0, damageMult: 1, moveSpeedPct: 0, dashCdReduce: 0, bagCapacity: 0 };
    for (const slot of GEAR_SLOTS) {
      const id = profileState.loadout[slot];
      const def = id ? getGear(id) : undefined;
      if (!def) continue;
      out.maxEhp += def.effects.maxEhp ?? 0;
      out.damageMult *= def.effects.damageMult ?? 1;
      out.moveSpeedPct += def.effects.moveSpeedPct ?? 0;
      out.dashCdReduce += def.effects.dashCdReduce ?? 0;
      out.bagCapacity += def.effects.bagCapacity ?? 0;
    }
    return out;
  }

  /** 关闭重开（状态变了整体重建，无 diff 成本——面板是低频 UI）。 */
  private rebuild(): void {
    const pos = this.container ? { x: this.container.x, y: this.container.y } : null;
    this.close();
    this.build();
    if (pos && this.container) { this.container.setPosition(pos.x, pos.y); }
  }
}

/** 稀有度 → 颜色（与 GEAR_RARITY_META 的 css 色对齐，转数值避免 parse）。 */
const RARITY_COLORS: Record<string, number> = {
  common: 0x9fd8e8,
  rare: 0x67e8f9,
  epic: 0xc084fc
};

const RARITY_LABEL: Record<string, string> = {
  common: '普通',
  rare: '稀有',
  epic: '史诗'
};

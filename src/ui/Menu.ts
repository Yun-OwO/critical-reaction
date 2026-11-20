import Phaser from 'phaser';
import { AudioDirector } from '../game/audio/AudioDirector';
import { attachUiSoundLayer, setUiSoundSink, uiSfx } from './uiSound';
import { getVisualQuality, setVisualQuality, visualEffectsSummary, visualQualityLabel } from '../game/visual/quality';
import { applyAdaptiveResolution, getSettings, toggleSetting, resolutionTierLabel, frameCapLabel, FRAME_CAPS, type AspectRatio, type ResolutionTier } from '../game/state/SettingsState';
import { dyes, resolveMix, getMixPreview } from '../game/data/dyes';
import {
  relicDefs, getRelicEffect, getRarityColor, getRarityLabel, isRelicUnlocked,
  RELIC_SLOTS, activeRelicSets, relicSlotUsage,
  type UnlockKind, type RelicProgress
} from '../game/data/relics';
import { gameState } from '../game/state/GameState';
import { profileState, toggleRelic, equipDyePair, upgradeRelic, getRelicLevel, relicUpgradeCost, getWeaponLevel, getWeaponForm, upgradeWeapon, setWeaponForm, buyGear, getWarehouseCount, toggleGearSlot, unequipGearSlot } from '../game/state/ProfileState';
import { MAX_WEAPON_LEVEL, weaponUpgradeCost, weapons } from '../game/data/weapons';
import { GEAR_RARITY_META, GEAR_SLOTS, GEAR_SLOT_META, gearsForSlot, getGear, warehouseCount, type GearSlot } from '../game/data/gear';
import { iconSvg, resolveIconName } from '../game/visual/iconPaths';
import { attachRenderGate } from './renderGate';

declare global {
  interface Window { __panelBackdropGate?: boolean }
}

type Tab = '画面' | '声音' | '操作' | '游戏性' | '开发者';
const tabs: Tab[] = ['画面', '声音', '操作', '游戏性'];
let activeTab: Tab = '画面';

function isMobile(): boolean {
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
}

function element<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function showPanel(id: 'settings-panel' | 'dye-panel' | 'relic-panel' | 'weapon-panel' | 'gear-panel'): void {
  const settings = element<HTMLElement>('settings-panel');
  const dye = element<HTMLElement>('dye-panel');
  const relic = element<HTMLElement>('relic-panel');
  const weapon = element<HTMLElement>('weapon-panel');
  const gear = element<HTMLElement>('gear-panel');
  [settings, dye, relic, weapon, gear].forEach((panel) => panel?.classList.remove('is-exiting'));
  settings?.toggleAttribute('hidden', id !== 'settings-panel');
  dye?.toggleAttribute('hidden', id !== 'dye-panel');
  relic?.toggleAttribute('hidden', id !== 'relic-panel');
  weapon?.toggleAttribute('hidden', id !== 'weapon-panel');
  gear?.toggleAttribute('hidden', id !== 'gear-panel');
  updateHints();
}

function updateHints(): void {
  const settingsHint = element<HTMLElement>('settings-hint');
  const mobile = isMobile();
  if (settingsHint) {
    settingsHint.textContent = (mobile ? '点击右侧数值修改' : '点击右侧数值修改 · ←/→ 调整画面质量 · Esc 返回') + ' · 渲染始终垂直同步于面板刷新（rAF）' + ' · UI-03';
  }
}

function boolLabel(v: boolean): string { return v ? '开启' : '关闭'; }
function numLabel(v: number, suffix: string): string { return `${v}${suffix}`; }

function renderSettings(): void {
  const content = element<HTMLElement>('settings-content');
  if (!content) return;
  const settings = getSettings();
  const aspectLabels: Record<AspectRatio, string> = { '16:9': '16:9', '20:9': '20:9', auto: '自动' };
  const rows = activeTab === '画面'
    ? [
        ['画面比例', aspectLabels[settings.aspectRatio], 'aspect-ratio'],
        ['渲染分辨率', resolutionTierLabel(settings.resolutionTier), 'resolution'],
        ['光影质量', visualQualityLabel(getVisualQuality()), 'quality'],
        ['Bloom 光晕', boolLabel(settings.bloomEnabled), 'bloom'],
        ['动态环境光', boolLabel(settings.ambientEnabled), 'ambient'],
        ['动态阴影', boolLabel(settings.shadowEnabled), 'shadow'],
        ['屏幕震动', boolLabel(settings.shakeEnabled), 'shake'],
        ['战斗帧率上限', frameCapLabel(settings.frameCap), 'frame-cap']
      ]
    // 帧率行 hint：垂直同步说明（rAF 天然与面板 vsync 锁定，无独立开关）——
    // 由 renderSettings 的 hints 机制标注
    : activeTab === '声音'
      ? [['主音量', numLabel(settings.volume, '%'), 'volume'], ['音效', boolLabel(settings.effectsEnabled), 'effects'], ['环境音', boolLabel(settings.ambientSoundEnabled), 'ambient-sound'], ['冲刺反馈', boolLabel(settings.dashSoundEnabled), 'dash-sound']]
      : activeTab === '操作'
        ? [['移动方式', 'WASD / 摇杆', 'movement'], ['攻击方式', '左键 / 空格', 'attack'], ['冲刺方式', '鼠标右键', 'dash'], ['状态切换', 'R 键', 'mode']]
        : activeTab === '开发者'
          ? [
              ['调试叠层（FPS）', boolLabel(settings.devOverlayEnabled), 'dev-overlay'],
              ['显示碰撞箱', boolLabel(settings.devHitboxEnabled), 'dev-hitbox']
            ]
          : [['自动瞄准', '视野内单位', 'aim'], ['电子反馈', boolLabel(settings.electronFeedbackEnabled), 'electron-feedback'], ['辅助提示', boolLabel(settings.hintsEnabled), 'hints']];
  content.innerHTML = rows.map(([label, value, key]) => `<div class="setting-row"><span class="setting-label">${label}</span><button class="setting-value" type="button" data-setting="${key}">${value}<span class="setting-chevron">›</span></button></div>`).join('');
  const rowHints: Record<string, string> = {
    'resolution': '最高档 = 设备物理像素 1:1（最清晰、最耗电）· 降低可减少发热与掉帧 · 切换即时生效',
    'frame-cap': '仅战斗生效 · 大厅恒为 60（低于 60 时跟随）· 无上限 = 每个 rAF 拍步进（跟随面板 vsync）· 90 档为非整数逼近：90Hz 面板选 90 可得 90fps'
  };
  content.querySelectorAll<HTMLButtonElement>('[data-setting]').forEach((button) => {
    button.addEventListener('click', () => adjustSetting(button.dataset.setting ?? ''));
    button.addEventListener('pointerenter', () => {
      const hint = document.getElementById('settings-hint');
      if (hint && rowHints[button.dataset.setting ?? '']) hint.textContent = rowHints[button.dataset.setting ?? ''];
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((button) => {
    button.classList.toggle('active', button.dataset.tab === activeTab);
  });
}

function cycleQuality(direction: number): void {
  const options = ['auto', 'low', 'medium', 'high'] as const;
  const index = options.indexOf(getVisualQuality());
  setVisualQuality(options[(index + direction + options.length) % options.length]);
  renderSettings();
}

function cycleAspectRatio(): void {
  const options: AspectRatio[] = ['16:9', '20:9', 'auto'];
  const settings = getSettings();
  const index = options.indexOf(settings.aspectRatio);
  const next = options[(index + 1) % options.length];
  try { localStorage.setItem('critical-reaction-setting-aspect-ratio', next); } catch { /* noop */ }
  renderSettings();
  // 延迟刷新页面以应用新的画面比例
  window.location.reload();
}

const RESOLUTION_OPTIONS: ResolutionTier[] = ['native', '2160p', '1440p', '1080p', '720p', '540p'];

function cycleResolution(): void {
  const s = getSettings();
  const index = RESOLUTION_OPTIONS.indexOf(s.resolutionTier);
  const next = RESOLUTION_OPTIONS[(index + 1) % RESOLUTION_OPTIONS.length];
  try { localStorage.setItem('critical-reaction-setting-resolution', next); } catch { /* noop */ }
  renderSettings();
  // 即时生效：与画面比例走的是同一条应用通道（applyAdaptiveResolution 对未变化是空操作）。
  // 比例切换要 reload 是因为 initGame 的 gameConfig 已定型；分辨率只需 setGameSize。
  if (uiGame) applyAdaptiveResolution(uiGame);
}

function cycleFrameCap(): void {
  const s = getSettings();
  const index = FRAME_CAPS.indexOf(s.frameCap);
  const next = FRAME_CAPS[(index + 1) % FRAME_CAPS.length];
  try { localStorage.setItem('critical-reaction-setting-frame-cap', String(next)); } catch { /* noop */ }
  // 即时生效：设置面板只能在大厅打开——大厅上限 = min(60, 设置值)；
  // 战斗场景在 create 时读取（下一局生效，与画面比例同一策略）。
  const pacer = (window as unknown as { __framePacer?: { setCapFps(fps: number): void } }).__framePacer;
  const lobbyActive = uiGame?.scene.getScene('LobbyScene')?.sys.isActive() ?? false;
  // 无上限（0）在大厅同样收敛到 60：大厅过场动画只需要 60，且省电。
  pacer?.setCapFps(lobbyActive ? (next === 0 ? 60 : Math.min(60, next)) : next);
  renderSettings();
}

function adjustSetting(key: string): void {
  if (key === 'quality') { cycleQuality(1); return; }
  if (key === 'aspect-ratio') { cycleAspectRatio(); return; }
  if (key === 'resolution') { cycleResolution(); return; }
  if (key === 'frame-cap') { cycleFrameCap(); return; }
  if (key === 'volume') {
    const s = getSettings();
    const next = s.volume >= 100 ? 0 : s.volume + 25;
    try { localStorage.setItem('critical-reaction-setting-volume', String(next)); } catch { /* noop */ }
    renderSettings();
    return;
  }
  if (['bloom', 'shadow', 'ambient', 'shake', 'effects', 'ambient-sound', 'electron-feedback', 'hints', 'dash-sound', 'dev-overlay', 'dev-hitbox'].includes(key)) {
    toggleSetting(key);
    renderSettings();
    return;
  }
  renderSettings();
}

/**
 * 全屏后强制屏幕转横屏。
 *
 * 为什么必须显式锁：浏览器里 requestFullscreen() 只是把页面铺满视口，**不会旋转屏幕**。
 * 竖屏手机全屏后视口仍是竖屏，而 getResolutionForAspectRatio('auto') 忠实镜像视口方向，
 * 于是算出竖屏内部分辨率（如 887×1920）——这正是"全屏后仍是竖屏比例"的直接原因。
 * 延迟重算本身没问题，它只是忠实地跟随了一个竖屏视口；缺的是把视口转成横屏这一步。
 *
 * APK 侧不受影响：AndroidManifest 已设 android:screenOrientation="userLandscape"，
 * 由系统层强制横屏，Web 层这个锁在 Capacitor 里也不会触发（无 document.fullscreenElement）。
 *
 * 约束与容错：screen.orientation.lock() 只在全屏态下可用，且 iOS Safari 完全未实现
 * （返回的 Promise 会 reject）。故一律吞掉失败——锁不上就退回"跟随设备方向"，非致命。
 */
function lockLandscapeOrientation(): void {
  // TS 的 lib.dom 未声明 lock/unlock（非 W3C 标准成员），但 Chrome/Edge/Android WebView
  // 已实现多年，故在此做局部类型断言，不污染全局类型
  const orientation = screen.orientation as ScreenOrientation & {
    lock?: (orientation: string) => Promise<void>;
    unlock?: () => void;
  };
  if (!orientation?.lock) return;
  try {
    // 用 'landscape' 而非 'landscape-primary'：跟随用户当前握持侧，不强制某一方向
    void orientation.lock('landscape').catch(() => { /* 不支持则退回跟随设备 */ });
  } catch { /* 同步抛错同样吞掉 */ }
}

/* ── 染色工作台 ─────────────────────────────────── */

let dyePrimaryIdx = 0;
let dyeSecondaryIdx = 1;
/** 上一轮渲染注册的全局监听释放函数（面板反复打开时避免累积）。 */
let dyeWheelCleanup: (() => void) | null = null;

/** 将当前选择写入 gameState（实时应用），并持久化到档案（跨局生效）。 */
function applyDyeState(): void {
  const p = dyes[dyePrimaryIdx];
  const s = dyes[dyeSecondaryIdx];
  gameState.dyeSlots[0].dyeId = p.id;
  gameState.dyeSlots[0].purity = 1;
  gameState.dyeSlots[1].dyeId = s.id;
  gameState.dyeSlots[1].purity = 0.5;
  const mix = resolveMix(p.id, s.id);
  gameState.dyeSlots[2].dyeId = mix ? mix.resultId : null;
  gameState.dyeSlots[2].purity = 0.25;
  gameState.dyeColor = p.hex;
  equipDyePair(p.id, s.id);
}

function renderDyeWorkbench(): void {
  const content = element<HTMLElement>('dye-workbench-content');
  if (!content) return;
  const primary = dyes[dyePrimaryIdx];
  const secondary = dyes[dyeSecondaryIdx];
  const preview = getMixPreview(primary.id, secondary.id);

  // 左右滚轮：列出全部 9 色，居中项为当前选择
  const wheelItems = (kind: 'primary' | 'secondary', current: number): string =>
    dyes.map((d, i) =>
      `<div class="dye-wheel-item ${i === current ? 'sel' : ''}" data-dye-${kind}="${i}" style="--dc:${d.color}">
        <span class="dye-swatch-swatch"></span>
        <span class="dye-swatch-name">${d.name}</span>
      </div>`
    ).join('');

  // 滚轮外包一层相对定位容器，用于放置常驻的中央选择框
  const wheelCol = (kind: 'primary' | 'secondary', title: string, current: number): string =>
    `<div class="dye-col ${kind}">
      <div class="dye-col-title">${title}</div>
      <div class="dye-wheel-wrap">
        <div class="dye-wheel" data-wheel="${kind}">${wheelItems(kind, current)}</div>
        <div class="dye-wheel-frame"></div>
      </div>
    </div>`;

  let html = '<div class="dye-bench">';
  html += '<div class="dye-presets">';
  html += wheelCol('primary', '主染料 · 100%　滚动 / 点击选择', dyePrimaryIdx);
  html += `<div class="dye-center"><div class="dye-result filled" style="--dc:${preview.color}"></div>
    <div class="dye-result-name">${preview.name}</div>
    <div class="dye-result-effect">${preview.effect}</div></div>`;
  html += wheelCol('secondary', '副染料 · 50%　滚动 / 点击选择', dyeSecondaryIdx);
  html += '</div></div>';
  content.innerHTML = html;

  // 只更新中央结果色块，避免整面板重绘打断滚动
  const updateWheelResult = (): void => {
    const p = dyes[dyePrimaryIdx];
    const s = dyes[dyeSecondaryIdx];
    const pv = getMixPreview(p.id, s.id);
    const center = content.querySelector<HTMLElement>('.dye-center');
    if (!center) return;
    const res = center.querySelector<HTMLElement>('.dye-result');
    const name = center.querySelector<HTMLElement>('.dye-result-name');
    const effect = center.querySelector<HTMLElement>('.dye-result-effect');
    if (res) {
      res.classList.add('filled');
      res.style.setProperty('--dc', pv.color);
      res.classList.remove('flash'); void res.offsetWidth; res.classList.add('flash');
    }
    if (name) name.textContent = pv.name;
    if (effect) effect.textContent = pv.effect;
  };

  // 释放上一轮面板注册的全局监听，避免反复打开时累积
  if (dyeWheelCleanup) dyeWheelCleanup();
  const cleanups: Array<() => void> = [];

  const setupWheel = (kind: 'primary' | 'secondary'): void => {
    const wheel = content.querySelector<HTMLElement>(`[data-wheel="${kind}"]`);
    if (!wheel) return;
    const items = Array.from(wheel.querySelectorAll<HTMLElement>('.dye-wheel-item'));
    if (items.length === 0) return;

    const currentIndex = (): number => (kind === 'primary' ? dyePrimaryIdx : dyeSecondaryIdx);

    /**
     * 首尾项也要能被顶到正中，所以用实测像素补足上下内边距。
     * （原先的 calc(50% - 34px) 里百分比按容器「宽度」解析，PC 宽面板下会严重失准，
     *   导致首尾项永远无法居中、选中框与高亮项错位。）
     */
    const applyPadding = (): void => {
      const pad = Math.max(0, wheel.clientHeight / 2 - items[0].offsetHeight / 2);
      wheel.style.paddingTop = `${pad}px`;
      wheel.style.paddingBottom = `${pad}px`;
      // 选择框高度贴合实际行高，保证高亮项正好落在框内
      const frame = wheel.parentElement?.querySelector<HTMLElement>('.dye-wheel-frame');
      if (frame) frame.style.setProperty('--frame-h', `${items[0].offsetHeight + 10}px`);
    };

    const centerOn = (index: number, smooth: boolean): void => {
      const it = items[index];
      if (!it) return;
      const top = it.offsetTop - (wheel.clientHeight - it.offsetHeight) / 2;
      if (Math.abs(wheel.scrollTop - top) < 1) return;
      wheel.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
    };

    /** 距滚动容器正中最近的项（一律以实际几何为准，避免索引漂移）。 */
    const nearestIndex = (): number => {
      const centerY = wheel.scrollTop + wheel.clientHeight / 2;
      let best = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      items.forEach((it, i) => {
        const d = Math.abs(it.offsetTop + it.offsetHeight / 2 - centerY);
        if (d < bestDist) { bestDist = d; best = i; }
      });
      return best;
    };

    const commit = (index: number): void => {
      if (index === currentIndex()) return;
      if (kind === 'primary') dyePrimaryIdx = index; else dyeSecondaryIdx = index;
      items.forEach((it, i) => it.classList.toggle('sel', i === index));
      uiSfx('toggle', 0.4);
      applyDyeState(); // 实时应用
      updateWheelResult();
    };

    applyPadding();
    centerOn(currentIndex(), false);

    // PC 滚轮：主动步进一档并居中。若交给原生滚动，会与 scroll-snap 互相拉扯，
    // 滚一小段又被吸回原位，表现为「滚了没反应」。
    let acc = 0;
    const onWheel = (ev: WheelEvent): void => {
      acc += ev.deltaY;
      const idx = nearestIndex();
      // 已在首/尾时不再拦截，放行给外层面板继续滚动
      if ((acc < 0 && idx <= 0) || (acc > 0 && idx >= items.length - 1)) {
        acc = 0;
        return;
      }
      ev.preventDefault();
      if (Math.abs(acc) < 40) return;
      const dir = acc > 0 ? 1 : -1;
      acc = 0;
      const next = Math.max(0, Math.min(items.length - 1, idx + dir));
      commit(next);
      centerOn(next, true);
    };
    wheel.addEventListener('wheel', onWheel, { passive: false });
    cleanups.push(() => wheel.removeEventListener('wheel', onWheel));

    // PC 点击：直接选中该项（此前只有 cursor:pointer，点击无响应）
    items.forEach((it, i) => {
      it.addEventListener('click', () => { commit(i); centerOn(i, true); });
    });

    // 触摸拖拽：滚动停止后吸附到最近项
    let timer = 0;
    const onScroll = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const idx = nearestIndex();
        commit(idx);
        centerOn(idx, false);
      }, 90);
    };
    wheel.addEventListener('scroll', onScroll, { passive: true });

    const onResize = (): void => { applyPadding(); centerOn(currentIndex(), false); };
    window.addEventListener('resize', onResize);
    cleanups.push(() => window.removeEventListener('resize', onResize));
  };

  setupWheel('primary');
  setupWheel('secondary');
  dyeWheelCleanup = () => { cleanups.forEach((fn) => fn()); dyeWheelCleanup = null; };
}

/* ── 遗物展示柜（编号卡片网格）────────────────── */

let selectedRelicId: string | null = null;

function relicHex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/**
 * 遗物柜（用户 m04367「布局非常混乱 / 不要 emoji」）：
 *
 * 旧实现是 2.5D 菱形磁贴 —— 54px 宽的盒子里塞「还原稳定器」这种五字名，
 * 只能竖排成「还原/稳定/器」，而且菱形投影步长小，磁贴互相压住。
 * 这里换成**正常的信息卡网格**：左侧一枚几何 SVG 图标，右侧名称/效果/等级/操作
 * 各占一行；菱形地板只留作背景纹理（`--relic-floor`），不再承担定位。
 *
 * 图标一律走 `iconSvg()`（`assets/icons/*.svg` 同一份路径数据）。
 * 不再用 Emoji：不同平台会渲染成不同字形，且项目字体子集里根本没有这些码位。
 */
function renderRelicPanel(): void {
  const content = element<HTMLElement>('relic-list-content');
  if (!content) return;
  const activeIds = profileState.activeRelicIds;
  const progress = profileState.progress;
  const usage = relicSlotUsage(activeIds);

  let html = '';
  // 状态条：按稀有度显示槽位占用（多槽激活后「激活了谁」一句话说不清，
  // 但「每一档还剩几个槽」是玩家真正需要的信息）
  html += `<div class="relic-activebar">`;
  for (const r of ['common', 'rare', 'legendary'] as const) {
    html += `<span class="relic-active-pill${usage[r] > 0 ? ' on' : ''}">${getRarityLabel(r)} ${usage[r]}/${RELIC_SLOTS[r]}</span>`;
  }
  html += `<span class="relic-active-tip">样本 ${profileState.samples} · 可用样本升级遗物</span>`;
  html += '</div>';

  // 触发中的套装：必须让玩家看见「我凑齐了什么」，否则联动等于白做
  const sets = activeRelicSets(activeIds);
  if (sets.length > 0) {
    html += '<div class="relic-activebar relic-sets">';
    for (const set of sets) {
      html += `<span class="relic-active-pill on">${iconSvg('schoolCat', 14)} ${set.name} · ${set.effect.description}</span>`;
    }
    html += '</div>';
  }

  html += '<div class="relic-grid">';
  relicDefs.forEach((def) => {
    const unlocked = isRelicUnlocked(def, progress);
    const isActive = activeIds.includes(def.id);
    const rarityHex = relicHex(getRarityColor(def.rarity));
    const rarityLabel = getRarityLabel(def.rarity);
    const level = getRelicLevel(def.id);
    const effect = getRelicEffect(def, level).description;
    const stateCls = !unlocked ? ' locked' : isActive ? ' active' : '';
    const selectCls = def.id === selectedRelicId ? ' selected' : '';
    const canUpgrade = unlocked && level < 2;

    html += `<button class="relic-card${stateCls}${selectCls}${canUpgrade ? ' has-upgrade' : ''}" type="button" data-relic-activate="${def.id}" style="--rc:${rarityHex}">`;
    html += `<span class="relic-card-icon">${
      unlocked ? iconSvg(resolveIconName(def.icon), 30) : iconSvg('lock', 26)
    }</span>`;
    html += '<span class="relic-card-main">';
    html += `<span class="relic-card-title"><b>${unlocked ? def.name : '未解锁'}</b>`;
    // 颜色由卡片上的 --rc 继承，标签本身只做描边（色带才是主编码）
    if (unlocked) html += `<em class="relic-rarity">${rarityLabel}</em>`;
    if (isActive) html += '<em class="relic-flag">已激活</em>';
    html += '</span>';
    if (unlocked) {
      html += `<span class="relic-effect">${effect}</span>`;
      html += `<span class="relic-meta">Lv.${level + 1} / 3${level < 2 ? '' : ' · 已满级'}</span>`;
    } else {
      const pct = Math.min(100, progressFor(def, progress));
      html += `<span class="relic-effect">${def.unlock.label}</span>`;
      html += `<span class="relic-progress"><i style="width:${pct}%"></i></span>`;
      html += `<span class="relic-meta">解锁进度 ${Math.round(pct)}%</span>`;
    }
    html += '</span>';
    // 升级（样本消耗，最高 Lv.3）：用 span 而不是嵌套 button（button 不能套 button）
    if (canUpgrade) {
      const cost = relicUpgradeCost(level);
      const afford = profileState.samples >= cost;
      html += `<span class="relic-upgrade${afford ? '' : ' disabled'}" data-relic-upgrade="${def.id}">升级 · ${cost} 样本</span>`;
    }
    html += '</button>';
  });
  html += '</div>';
  content.innerHTML = html;

  // 事件绑定：激活/放下 + 升级
  content.querySelectorAll<HTMLButtonElement>('[data-relic-activate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.relicActivate ?? '';
      const def = relicDefs.find((r) => r.id === id);
      if (!def || !isRelicUnlocked(def, profileState.progress)) return;
      selectedRelicId = id;
      void toggleRelic(id).then((ok) => {
        if (!ok) uiSfx('deny', 0.5); // 槽位已满 / 未解锁
        renderRelicPanel();
      });
    });
  });
  content.querySelectorAll<HTMLElement>('[data-relic-upgrade]').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation(); // 不触发卡片的激活/放下
      const id = btn.dataset.relicUpgrade ?? '';
      if (upgradeRelic(id)) {
        uiSfx('upgrade', 0.8);
      } else {
        uiSfx('deny', 0.5);
      }
      renderRelicPanel();
    });
  });
}

/**
 * 武器架（§7）：展示两把武器的等级与形态。
 * 形态必须满级才可选 —— 未满级时以锁定提示显示，避免玩家以为"选了没生效"。
 */
function renderWeaponPanel(): void {
  const content = element<HTMLElement>('weapon-list-content');
  if (!content) return;
  content.innerHTML = '';
  // 顶部只留一行摘要（原来是居中飘着的一行小字，既不是标题也不像数据）
  content.insertAdjacentHTML(
    'beforeend',
    `<div class="gear-summary"><span class="cr-chip" data-tone="gold">样本 ${profileState.samples}</span><span class="cr-row-label">升级消耗样本 · 形态在满级解锁</span></div>`,
  );

  for (const weapon of weapons) {
    const level = getWeaponLevel(weapon.id);
    const cost = weaponUpgradeCost(level);
    const activeForm = getWeaponForm(weapon.id);
    const section = document.createElement('section');
    section.className = 'wp-section';
    const costLabel = cost === null ? '已满级' : `${cost} 样本升级`;
    section.innerHTML = `
      <header class="wp-head">
        <h2>${weapon.name}</h2>
        <span class="cr-chip" data-tone="dim">Lv.${level}/${MAX_WEAPON_LEVEL}</span>
        <button class="cr-btn" data-size="sm" data-weapon-upgrade="${weapon.id}" ${cost === null ? 'disabled' : ''}>${costLabel}</button>
      </header>
      <p class="wp-stat">${weapon.type === 'melee' ? '近战' : '远程'} · 基础伤害 ${weapon.baseDamage} · 间隔 ${weapon.cooldown.toFixed(2)}s</p>
    `;
    const formList = document.createElement('div');
    formList.className = 'ui-tabs';
    for (const form of weapon.forms) {
      const btn = document.createElement('button');
      btn.className = `ui-button${activeForm === form.id ? ' active' : ''}`;
      btn.textContent = form.name;
      btn.title = form.desc;
      btn.disabled = level < MAX_WEAPON_LEVEL;
      if (level < MAX_WEAPON_LEVEL) btn.classList.add('disabled');
      btn.addEventListener('click', () => {
        setWeaponForm(weapon.id, activeForm === form.id ? null : form.id);
        uiSfx('panel-open', 0.7);
        renderWeaponPanel();
      });
      formList.appendChild(btn);
    }
    section.appendChild(formList);
    // 只展示「当前形态」的说明：四行小字并排堆叠是阅读成本最高的一种排版
    const selected = weapon.forms.find((f) => f.id === activeForm);
    const note = document.createElement('p');
    note.className = 'wp-note';
    note.textContent = level < MAX_WEAPON_LEVEL
      ? `形态在 Lv.${MAX_WEAPON_LEVEL} 解锁：${weapon.forms.map((f) => f.name).join(' / ')}`
      : selected
        ? `${selected.name}：${selected.desc}`
        : `未选择形态：${weapon.forms.map((f) => f.name).join(' / ')}`;
    section.appendChild(note);
    content.appendChild(section);
  }

  content.querySelectorAll<HTMLButtonElement>('[data-weapon-upgrade]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.weaponUpgrade ?? '';
      if (upgradeWeapon(id)) {
        uiSfx('upgrade', 0.8);
      } else {
        uiSfx('deny', 0.5);
      }
      renderWeaponPanel();
    });
  });
}

/**
 * 装备库（搜打撤局外经济）：
 * 上半部分是携带槽（出击生效、死亡丢失），下半部分按槽位列出可购买/可携带的装备。
 * 购买与携带分开成两个按钮，避免"点一下就既买了又带上了"的误操作。
 */
/** 装备库槽位筛选：移动端默认只看一个槽位（12 件一屏放不下，分层披露比滚动更接近游戏）。 */
let gearSlotFilter: GearSlot | 'all' | null = null;

function renderGearPanel(): void {
  const content = element<HTMLElement>('gear-list-content');
  if (!content) return;

  // 结构说明（P1）：原来「每个槽位一个 section + 每件两行」在 591px 体高里必须滚动，
  // 而滚动正是「像网页」的主因。改成「携带槽一行 + 全部装备一张卡片网格」：
  // 12 件 × 3 列 = 4 行，一屏放得下；槽位信息收进卡片头部的小芯片里。
  let html = '';
  html += '<div class="gear-summary">';
  html += `<span class="cr-chip" data-tone="gold">样本 ${profileState.samples}</span>`;
  html += `<span class="cr-row-label">仓库 ${warehouseCount(profileState.warehouse)} 件 · 撤离带出 · 死亡丢失</span>`;
  html += '</div>';

  html += '<div class="gear-loadout">';
  for (const slot of GEAR_SLOTS) {
    const meta = GEAR_SLOT_META[slot];
    const id = profileState.loadout[slot];
    const def = id ? getGear(id) : undefined;
    html += `<div class="gear-slot${def ? ' filled' : ''}">
      <span class="gear-slot-name">${iconSvg(resolveIconName(meta.icon), 13)} ${meta.name}</span>
      <b class="gear-slot-item">${def ? def.name : '空'}</b>
      ${def ? `<button class="cr-btn" data-size="sm" data-gear-unequip="${slot}">卸下</button>` : ''}
    </div>`;
  }
  html += '</div>';

  if (gearSlotFilter === null) {
    gearSlotFilter = window.matchMedia?.('(max-width: 600px)').matches ? 'armor' : 'all';
  }
  html += '<div class="gear-filter">';
  const filters: Array<{ id: GearSlot | 'all'; label: string }> = [
    { id: 'all', label: '全部' },
    ...GEAR_SLOTS.map((s) => ({ id: s, label: GEAR_SLOT_META[s].name })),
  ];
  for (const f of filters) {
    html += `<button class="cr-chip${gearSlotFilter === f.id ? ' on' : ''}" data-gear-filter="${f.id}" aria-pressed="${gearSlotFilter === f.id}">${f.label}</button>`;
  }
  html += '</div>';

  html += '<div class="gear-grid">';
  for (const slot of GEAR_SLOTS) {
    const meta = GEAR_SLOT_META[slot];
    if (gearSlotFilter !== 'all' && gearSlotFilter !== slot) continue;
    for (const g of gearsForSlot(slot)) {
      const own = getWarehouseCount(g.id);
      const equipped = profileState.loadout[slot] === g.id;
      const affordable = profileState.samples >= g.price;
      const rarity = GEAR_RARITY_META[g.rarity];
      html += `<article class="gear-card${equipped ? ' equipped' : ''}">
        <header class="gear-card-head">
          <span class="gear-card-icon">${iconSvg(resolveIconName(g.icon), 16)}</span>
          <b class="gear-card-name">${g.name}</b>
          <span class="cr-chip" data-tone="dim" style="color:${rarity.color};border-color:${rarity.color}44">${meta.name}</span>
        </header>
        <p class="gear-card-desc" title="${g.desc}"><span>${g.desc}</span><span class="gear-card-own">持有 ${own}</span></p>
        <footer class="gear-card-actions">
          <button class="cr-btn" data-size="sm" data-gear-buy="${g.id}" ${affordable ? '' : 'disabled'}>购买 ${g.price}</button>
          <button class="cr-btn" data-size="sm"${equipped ? ' data-variant="primary"' : ''} data-gear-equip="${slot}|${g.id}" ${own > 0 ? '' : 'disabled'}>${equipped ? '卸下' : '携带'}</button>
        </footer>
      </article>`;
    }
  }
  html += '</div>';
  content.innerHTML = html;

  content.querySelectorAll<HTMLButtonElement>('[data-gear-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      gearSlotFilter = (btn.dataset.gearFilter as GearSlot | 'all') ?? 'all';
      uiSfx('panel-open', 0.6);
      renderGearPanel();
    });
  });
  content.querySelectorAll<HTMLButtonElement>('[data-gear-buy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (buyGear(btn.dataset.gearBuy ?? '')) uiSfx('confirm', 0.8);
      else uiSfx('deny', 0.5);
      renderGearPanel();
    });
  });
  content.querySelectorAll<HTMLButtonElement>('[data-gear-equip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [slot, id] = (btn.dataset.gearEquip ?? '').split('|');
      toggleGearSlot(slot as GearSlot, id);
      uiSfx('panel-open', 0.7);
      renderGearPanel();
    });
  });
  content.querySelectorAll<HTMLButtonElement>('[data-gear-unequip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      unequipGearSlot(btn.dataset.gearUnequip as GearSlot);
      uiSfx('panel-open', 0.7);
      renderGearPanel();
    });
  });
}

/** 计算解锁进度百分比（0-100）。 */
function progressFor(def: { unlock: { kind: UnlockKind; target: number } }, p: RelicProgress): number {
  let cur = 0;
  switch (def.unlock.kind) {
    case 'samples': cur = p.samples; break;
    case 'kills': cur = p.kills; break;
    case 'depth': cur = p.bestDepth; break;
    case 'layer': cur = p.bestLayer; break;
    case 'boss': cur = p.bossKills; break;
  }
  return (cur / Math.max(1, def.unlock.target)) * 100;
}

/**
 * UI 音效 —— 与战斗音共用同一个 AudioDirector。
 *
 * 具体实现已收敛到 src/ui/uiSound.ts：那边除了 `uiSfx(key, volume)`，
 * 还挂了一层 document 级事件委托（`attachUiSoundLayer`），
 * 任何 `button` / `.ui-button` / `.setting-row` / `.relic-card` 等可交互元素
 * 即使没手写音效也会发声 —— 目的是让「新增按钮忘了配音」不再可能发生。
 * 这里保留 `uiAudio` 只是为了让 director 的生命周期跟 mountMenuUi 绑定。
 */
let uiGame: Phaser.Game | null = null;
let uiAudio: AudioDirector | null = null;

/**
 * 面板动画期的 backdrop 门控（用户 2026-10-25「HTML UI 动画卡顿」）：
 * backdrop-filter 在 220ms 开启动画的每一帧都对全屏战斗画面重跑高斯模糊
 * （真机 1080×2400 双 pass），是面板弹出卡顿的根因。这里给每个面板挂
 * animationstart/animationend：动画进行中加 .is-anim（CSS 侧禁 backdrop、
 * 加深底色兜底），结束后恢复磨砂。静态期的磨砂观感不变。
 */
export function attachPanelBackdropGate(): void {
  if (window.__panelBackdropGate) return;
  window.__panelBackdropGate = true;
  document.addEventListener('animationstart', (e) => {
    const t = e.target as HTMLElement | null;
    if (t && t.classList && (t.classList.contains('ui-panel') || t.classList.contains('event-panel')
      || t.classList.contains('report-panel') || t.classList.contains('upgrade-card'))
      && /^(panel-in|panel-out|card-in|report-in|lab-reveal|lab-reveal-center|overlay-fade-out)/.test(e.animationName)) {
      t.classList.add('is-anim');
    }
  });
  document.addEventListener('animationend', (e) => {
    const t = e.target as HTMLElement | null;
    if (t && t.classList && /^(panel-in|panel-out|card-in|report-in|lab-reveal|lab-reveal-center)/.test(e.animationName)) {
      t.classList.remove('is-anim');
    }
  });
}

export function mountMenuUi(game: Phaser.Game): void {
  attachPanelBackdropGate();
  attachRenderGate(game);
  uiGame = game;
  // 音频宿主用当前活跃场景（大厅），随 mountMenuUi 生命周期存在
  const host = game.scene.getScenes(true)[0];
  if (host) {
    uiAudio = new AudioDirector({ scene: host, maxVoices: 8 });
    uiAudio.unlock();
    // 全局 UI 音效：显式按键 + 委托层的兜底（见 src/ui/uiSound.ts）
    const director = uiAudio;
    setUiSoundSink({
      play: (options) => director.play(options),
      unlock: () => director.unlock()
    });
    attachUiSoundLayer();
  }
  const mobile = isMobile();
  updateHints();
  // ---- 全屏切换后重算自适应比例 ----
  // 全屏/退出全屏会连发 fullscreenchange + resize，且浏览器落位时序不一：
  // 防抖到尺寸稳定后再按最终视口重算内部分辨率（模块加载时算的那份是全屏前的旧比例）。
  // 非全屏状态下的窗口缩放不重算：避免移动端地址栏收起/软键盘等频繁触发画布重建。
  let resolutionTimer = 0;
  const scheduleAdaptiveResolution = (): void => {
    window.clearTimeout(resolutionTimer);
    resolutionTimer = window.setTimeout(() => applyAdaptiveResolution(game), 150);
  };
  // 全屏后的多次确认：竖屏进入 → 全屏转横屏时，resize 事件可能在 fullscreenchange
  // 之前就到齐（防抖读到的是旧视口），且部分浏览器旋转动画分多帧落位。
  // 因此全屏切换后在 150ms / 500ms / 1200ms 三个时点各重算一次——
  // applyAdaptiveResolution 内部对"分辨率未变化"是空操作，重复调用安全。
  const onFullscreenChange = (): void => {
    // 全屏后必须先锁横屏：requestFullscreen() 只铺满视口、不旋转屏幕，
    // 竖屏进全屏仍是竖屏视口 → auto 比例镜像出竖屏内部分辨率（"全屏后仍是竖屏比例"）。
    // 锁定是异步的，屏幕转过来会再发 resize/orientationchange，下面的重算已覆盖那些时机。
    if (document.fullscreenElement) lockLandscapeOrientation();
    scheduleAdaptiveResolution();
    window.setTimeout(() => applyAdaptiveResolution(game), 500);
    window.setTimeout(() => applyAdaptiveResolution(game), 1200);
  };
  const onWindowResize = (): void => {
    // APK（Capacitor）内没有 fullscreenElement，但沉浸式布局稳定后视口会变（如刚启动时
    // 状态栏 inset 尚未收起），必须跟着重算内部分辨率；浏览器里仍保持原判定避免地址栏抖动
    const inApp = typeof window !== 'undefined' && 'Capacitor' in window;
    if (document.fullscreenElement || inApp) scheduleAdaptiveResolution();
  };
  // 旋转事件（竖↔横）：全屏下旋转不触发 fullscreenchange，必须单独监听
  const onOrientationChange = (): void => {
    const inApp = typeof window !== 'undefined' && 'Capacitor' in window;
    if (document.fullscreenElement || inApp) {
      scheduleAdaptiveResolution();
      window.setTimeout(() => applyAdaptiveResolution(game), 600);
    }
  };
  document.addEventListener('fullscreenchange', onFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onFullscreenChange);
  window.addEventListener('resize', onWindowResize);
  window.addEventListener('orientationchange', onOrientationChange);
  window.screen?.orientation?.addEventListener?.('change', onOrientationChange);
  // 隐藏触发按钮：LobbyScene 交互点会调用 .click() 打开对应面板
  element<HTMLButtonElement>('open-settings')?.addEventListener('click', () => {
    uiSfx('panel-open'); // 面板打开
    showPanel('settings-panel');
    renderSettings();
  });
  element<HTMLButtonElement>('back-home')?.addEventListener('click', () => {
    const settings = element<HTMLElement>('settings-panel');
    settings?.classList.add('is-exiting');
    window.setTimeout(() => {
      settings?.setAttribute('hidden', '');
      settings?.classList.remove('is-exiting');
      updateHints();
    }, 180);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      uiSfx('alert', 0.5); // 标签切换（源：di=切换）
      activeTab = (button.dataset.tab ?? '画面') as Tab;
      renderSettings();
    });
  });
  // 染色工作台
  element<HTMLButtonElement>('open-dye-workbench')?.addEventListener('click', () => {
    uiSfx('panel-open'); // 面板打开
    showPanel('dye-panel');
    renderDyeWorkbench();
  });
  element<HTMLButtonElement>('dye-back')?.addEventListener('click', () => {
    uiSfx('collapse', 0.45); // 面板收起
    const panel = element<HTMLElement>('dye-panel');
    panel?.classList.add('is-exiting');
    window.setTimeout(() => { panel?.setAttribute('hidden', ''); panel?.classList.remove('is-exiting'); updateHints(); }, 180);
  });
  // 遗物展示柜
  element<HTMLButtonElement>('open-relic-panel')?.addEventListener('click', () => {
    uiSfx('panel-open'); // 面板打开
    showPanel('relic-panel');
    renderRelicPanel();
  });
  element<HTMLButtonElement>('relic-back')?.addEventListener('click', () => {
    uiSfx('collapse', 0.45); // 面板收起
    const panel = element<HTMLElement>('relic-panel');
    panel?.classList.add('is-exiting');
    window.setTimeout(() => { panel?.setAttribute('hidden', ''); panel?.classList.remove('is-exiting'); updateHints(); }, 180);
  });
  // 武器架
  element<HTMLButtonElement>('open-weapon-panel')?.addEventListener('click', () => {
    uiSfx('panel-open'); // 面板打开
    showPanel('weapon-panel');
    renderWeaponPanel();
  });
  element<HTMLButtonElement>('weapon-back')?.addEventListener('click', () => {
    uiSfx('collapse', 0.45); // 面板收起
    const panel = element<HTMLElement>('weapon-panel');
    panel?.classList.add('is-exiting');
    window.setTimeout(() => { panel?.setAttribute('hidden', ''); panel?.classList.remove('is-exiting'); updateHints(); }, 180);
  });
  // 装备库（搜打撤局外经济）
  element<HTMLButtonElement>('open-gear-panel')?.addEventListener('click', () => {
    uiSfx('panel-open'); // 面板打开
    showPanel('gear-panel');
    renderGearPanel();
  });
  element<HTMLButtonElement>('gear-back')?.addEventListener('click', () => {
    uiSfx('collapse', 0.45); // 面板收起
    const panel = element<HTMLElement>('gear-panel');
    panel?.classList.add('is-exiting');
    window.setTimeout(() => { panel?.setAttribute('hidden', ''); panel?.classList.remove('is-exiting'); updateHints(); }, 180);
  });
  if (!mobile) {
    window.addEventListener('keydown', (event) => {
      const settingsHidden = element<HTMLElement>('settings-panel')?.hasAttribute('hidden');
      if (settingsHidden) return;
      if (event.key === 'Escape') {
        const settings = element<HTMLElement>('settings-panel');
        if (settings && !settings.hasAttribute('hidden')) {
          settings.classList.add('is-exiting');
          window.setTimeout(() => {
            settings.setAttribute('hidden', '');
            settings.classList.remove('is-exiting');
            updateHints();
          }, 180);
        }
      }
      if (event.key === 'ArrowLeft') cycleQuality(-1);
      if (event.key === 'ArrowRight') cycleQuality(1);
    });
  }
  renderSettings();
}

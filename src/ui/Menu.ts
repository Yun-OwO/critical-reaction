import Phaser from 'phaser';
import { AudioDirector } from '../game/audio/AudioDirector';
import { attachUiSoundLayer, setUiSoundSink, uiSfx } from './uiSound';
import { getVisualQuality, setVisualQuality, visualEffectsSummary, visualQualityLabel } from '../game/visual/quality';
import { applyAdaptiveResolution, getSettings, toggleSetting, resolutionTierLabel, frameCapLabel, FRAME_CAPS, type AspectRatio, type ResolutionTier } from '../game/state/SettingsState';
import { clearAllLocalData } from '../game/state/clearLocalData';
import { developerSettingsRows, resolveClearDataClick, CLEAR_DATA_CONFIRM_MS } from './settingsRows';
import { dyes, resolveMix, getMixPreview, tryMix } from '../game/data/dyes';
import {
  relicDefs, getRelicEffect, getRarityColor, getRarityLabel, isRelicUnlocked,
  RELIC_SLOTS, activeRelicSets, relicSlotUsage,
  type UnlockKind, type RelicProgress
} from '../game/data/relics';
import { gameState } from '../game/state/GameState';
import { profileState, toggleRelic, equipDyePair, upgradeRelic, getRelicLevel, relicUpgradeCost, getWeaponLevel, getWeaponForm, upgradeWeapon, setWeaponForm, buyGear, getWarehouseCount, toggleGearSlot, unequipGearSlot } from '../game/state/ProfileState';
import { MAX_WEAPON_LEVEL, weaponUpgradeCost, weapons } from '../game/data/weapons';
import { weaponPreview } from './weaponPreview';
import { GEAR_RARITY_META, GEAR_SLOTS, GEAR_SLOT_META, gearsForSlot, getGear, warehouseCount, type GearSlot } from '../game/data/gear';
import { iconSvg, resolveIconName } from '../game/visual/iconPaths';
import { GearView, buildGearSnapshot, type GearFilterId } from './gearView';
import { flushSignals, signal } from './signal';
import { attachRenderGate, isPanelOpen, PANEL_IDS, sleepRenderGate, type PanelId } from './renderGate';
import { clearMotion, playInList, playOut, playPress, restartStaticAnimations } from './motion';
import { suppressRenderGate } from './renderGate';
import { adoptLayoutHiding, isClosed, setClosed } from './panelVisibility';
import { linkKeywords } from '../game/data/keywords';

declare global {
  interface Window { __panelBackdropGate?: boolean }
}

type Tab = '画面' | '声音' | '操作' | '游戏性' | '开发者';
const tabs: Tab[] = ['画面', '声音', '操作', '游戏性'];
let activeTab: Tab = '画面';
/** 调试模式（调试叠层开启）下「清除数据」的二次确认窗口结束时刻（ms）。 */
let clearDataArmedUntil = 0;
let clearDataArmTimer: number | null = null;
let clearDataBusy = false;

function isMobile(): boolean {
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
}

function element<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function showPanel(id: PanelId): void {
  // 先睡游戏循环再切 hidden：observer 的微任务赶不上这一帧，
  // 那一帧仍会跑一次整世界重绘，正好压在面板入场动画的起始帧上（用户 m06529 的卡顿）。
  sleepRenderGate();
  for (const panelId of PANEL_IDS) {
    const panel = element<HTMLElement>(panelId);
    if (!panel) continue;
    // 上一轮退场会留下 `cr-out-*` 动效类（closePanel 只清 is-exiting）。残留类让
    // `.ui-panel` 的静态入场动画（cr-rise-in, both）在重开时被同名动画的
    // 「已结束」状态顶掉——浏览器对同一元素同名动画不重播，面板第一次重开
    // 直接以终态出现（opacity 1，无过渡），第二次以后才恢复。打开前清掉全部
    // 动效类并强制回流，让入场动画从头播（用户 2026-11-28「第一次出现无过渡」）。
    clearMotion(panel);
    // 强制回流：同一帧内「摘类 + 重挂」浏览器不会重播动画（见 playIn 的同款处理）。
    void panel.offsetWidth;
    panel.classList.remove('is-exiting');
    // 关闭态走 is-closed（visibility 隐藏、保留布局），不是 hidden（display:none）：
    // 首次打开不再付「首次布局」的 183~233ms（见 panelVisibility.ts 顶部实测）。
    setClosed(panel, panelId !== id);
    // 关键：必须**先**让它显示、再重启动画。
    // 之前在 `hidden` 还没摘掉时强制回流，元素仍处于 display:none，浏览器不给它
    // 建动画时间线，重启是空操作——于是只有「页面首次显示」那一次会播，
    // 之后每次重开都是终态（用户 2026-12-10「动画触发不稳定」实测：5 次里只有第 1 次有）。
    if (panelId === id) restartStaticAnimations(panel);
  }
  updateHints();
}

/**
 * 面板收起（用户 m07910 第 3 条：动效只有一套口径）。
 *
 * 原来五个「返回」按钮 + Esc 各写一遍 `classList.add('is-exiting')` +
 * `setTimeout(..., 180)`，时长硬编码且和 CSS 里的动画长度各说各话。
 * 现在统一走 `playOut()`：等 `animationend` 才真正 `hidden`，超时兜底。
 * `is-exiting` 期间 renderGate 已把面板算「已关」，所以循环在这一刻就醒，
 * 整世界重建被还在淡出的面板盖住。
 */
function closePanel(id: PanelId): void {
  const panel = element<HTMLElement>(id);
  if (!panel || isClosed(panel)) return;
  // 关闭设置面板时退掉「清除数据」的待确认状态，重开不能还停在「再次点击确认」。
  if (id === 'settings-panel') disarmClearData();
  panel.classList.add('is-exiting');
  void playOut(panel, 'rise').then(() => {
    setClosed(panel, true);
    panel.classList.remove('is-exiting');
    // 退场类一并清掉：残留的 cr-out-* 会让下一次 showPanel 的入场动画
    // 被浏览器判成「同名动画已结束」而不重播（见 showPanel 注释）。
    clearMotion(panel);
    updateHints();
  });
}

/**
 * 预热一个大厅面板：**走真实的打开路径**（showPanel + 对应 render*），
 * 强制一次布局与动画重启，然后原样收回。
 *
 * 为什么必须调用 render*：面板内容是**打开时才生成**的（renderGearPanel 一次
 * 建出 200+ 个节点），只在 DOM 里把 `hidden` 摘掉什么也预热不到——
 * 实测这种「只显示空壳」的预热对首次打开耗时毫无改善（190ms vs 191ms）。
 *
 * 返回面板最终的节点数，供诊断/测试核对「确实渲染过内容」。
 */
export function prewarmPanelRender(id: PanelId): number {
  const panel = element<HTMLElement>(id);
  if (!panel) return 0;
  const render = PANEL_RENDERERS[id];
  showPanel(id);
  render?.();
  void panel.offsetWidth; // 强制布局：这一步才是首次打开时的主要开销
  restartStaticAnimations(panel);
  const nodes = panel.querySelectorAll('*').length;
  // 复原：不走 closePanel（那会播 180ms 退场动画并排队回调），直接收回
  clearMotion(panel);
  panel.setAttribute('hidden', '');
  updateHints();
  return nodes;
}

/** 面板 id → 对应的渲染函数（真实打开时也是这两步：showPanel + render）。 */
const PANEL_RENDERERS: Record<PanelId, () => void> = {
  'settings-panel': renderSettings,
  'dye-panel': renderDyeWorkbench,
  'relic-panel': renderRelicPanel,
  'weapon-panel': renderWeaponPanel,
  'gear-panel': renderGearPanel
};

/** 预热期间挂起渲染门控，避免 showPanel 让主循环睡掉、冻住启动预载进度。 */
export function beginPanelPrewarm(): void {
  suppressRenderGate(true);
}

/** 预热结束：恢复门控（会按当前状态立刻同步一次）。 */
export function endPanelPrewarm(): void {
  suppressRenderGate(false);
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
          ? developerSettingsRows(settings, clearDataArmedUntil > Date.now()).map((row) => [row.label, row.value, row.key])
          : [['自动瞄准', '视野内单位', 'aim'], ['电子反馈', boolLabel(settings.electronFeedbackEnabled), 'electron-feedback'], ['辅助提示', boolLabel(settings.hintsEnabled), 'hints']];
  content.innerHTML = rows.map(([label, value, key]) => {
    const isClear = key === 'clear-data';
    const shown = isClear && clearDataBusy ? '清除中…' : value;
    const danger = isClear ? ' setting-row-danger' : '';
    const disabled = isClear && clearDataBusy ? ' disabled' : '';
    return `<div class="setting-row${danger}"><span class="setting-label">${label}</span><button class="setting-value" type="button" data-setting="${key}"${disabled}>${shown}<span class="setting-chevron">›</span></button></div>`;
  }).join('');
  const rowHints: Record<string, string> = {
    'resolution': '最高档 = 设备物理像素 1:1（最清晰、最耗电）· 降低可减少发热与掉帧 · 切换即时生效',
    'frame-cap': '仅战斗生效 · 大厅恒为 60（低于 60 时跟随）· 无上限 = 每个 rAF 拍步进（跟随面板 vsync）· 90 档为非整数逼近：90Hz 面板选 90 可得 90fps',
    'dev-overlay': '调试模式：开启后显示右上角调试叠层，并在本页出现「清除数据」选项',
    'clear-data': '清空存档、设置与画质后自动刷新，回到全新初始状态 · 需再点一次确认 · 仅调试模式开启时可见'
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
  // 大厅与战斗共用同一档位（2026-11-28 用户指令）：设置面板在大厅打开，
  // 所以改档位立刻应用到当前画布——大厅即时生效，战斗在下次 create 时读同一值。
  uiGame?.loop.setFPSLimit(next);
  renderSettings();
}

/** 取消「清除数据」的二次确认状态（切换页签/关闭面板/改其它设置时调用）。 */
function disarmClearData(): void {
  clearDataArmedUntil = 0;
  if (clearDataArmTimer !== null) {
    window.clearTimeout(clearDataArmTimer);
    clearDataArmTimer = null;
  }
}

/**
 * 「清除数据」点击：第一次进入二次确认（3s 窗口），窗口内再点一次才真正执行。
 * 清除成功后整页重载——存档在 IndexedDB、设置在 localStorage，重载后全部回到初始状态。
 */
function runClearData(): void {
  if (clearDataBusy) return;
  const result = resolveClearDataClick(clearDataArmedUntil, Date.now());
  if (!result.execute) {
    clearDataArmedUntil = result.armedUntil;
    if (clearDataArmTimer !== null) window.clearTimeout(clearDataArmTimer);
    clearDataArmTimer = window.setTimeout(() => {
      clearDataArmTimer = null;
      clearDataArmedUntil = 0;
      if (activeTab === '开发者') renderSettings();
    }, CLEAR_DATA_CONFIRM_MS);
    renderSettings();
    return;
  }
  disarmClearData();
  clearDataBusy = true;
  renderSettings();
  void clearAllLocalData().then((outcome) => {
    clearDataBusy = false;
    if (outcome.ok) {
      window.location.reload();
      return;
    }
    const hint = element<HTMLElement>('settings-hint');
    if (hint) hint.textContent = '清除数据失败：本地存储不可用，请稍后重试';
    renderSettings();
  });
}

function adjustSetting(key: string): void {
  if (key === 'clear-data') { runClearData(); return; }
  // 其它任何设置操作都取消「清除数据」的待确认状态，避免过期的确认被误触发。
  disarmClearData();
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
export function lockLandscapeOrientation(): void {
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

/* ── 染色工作台（光谱轴）────────────────────────── */

/**
 * 光谱顺序：按波长从长到短（红外 → 紫外），与真实光谱一致。
 * 这**不是** `dyes` 数组的下标顺序 —— 数组按 D01…D09 编号排，照抄会把「红外」
 * 摆在紫与紫外之间，读起来就是错的。
 */
const DYE_SPECTRUM_IDS = ['D09', 'D01', 'D02', 'D03', 'D04', 'D05', 'D06', 'D07', 'D08'];
const DYE_SPECTRUM = DYE_SPECTRUM_IDS
  .map((id) => dyes.findIndex((d) => d.id === id))
  .filter((i) => i >= 0);

/** 进化刻度上限：超过 5 级只显示满格，避免柱子戳出光谱带。 */
const DYE_EVO_TICKS = 5;

let dyePrimaryIdx = 0;
let dyeSecondaryIdx = 1;
/** 当前正在编辑的槽位：点光谱节点写进这一槽。 */
let dyeSlot: 'primary' | 'secondary' = 'primary';

/** 本局该染料的进化等级（局内喂养次数，见 GameScene.absorbDye）。 */
function dyeEvoLevel(id: string): number {
  return gameState.dyeEvolution?.[id] ?? 0;
}

/** 进化把效果抬到基准值的多少倍：每级 +30%，与 absorbDye 的 `effectValue * 0.3` 一致。 */
function dyeEvoMult(id: string): number {
  return 1 + 0.3 * dyeEvoLevel(id);
}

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

/**
 * 染色工作台：一条按真实波段配色的光谱轴（红外 → 紫外）。
 * 节点 = 染料，点击写入当前槽位；节点下方刻度柱 = 本局进化等级。
 * 用户 m07008 要求「更少的文字」与「体现进化」，所以这里没有滚轮、没有整句说明，
 * 只有「主 / 副 / 本局进化」三个词和一组可读的刻度。
 */
function renderDyeWorkbench(): void {
  const content = element<HTMLElement>('dye-workbench-content');
  if (!content) return;

  const span = Math.max(1, DYE_SPECTRUM.length - 1);
  const nodes = DYE_SPECTRUM.map((dyeIdx, i) => {
    const d = dyes[dyeIdx];
    // 只按横轴排（--x）：本作强制横屏（AndroidManifest screenOrientation=userLandscape），
    // 2026-12-12 起不再做竖屏适配，原来的 --y 竖排已随 portrait 媒体查询一起删除。
    const x = 4 + (i * 92) / span;
    // '620-750nm' → '620-750'；'<380nm' → '<380'
    const wl = d.wavelength.replace('nm', '');
    const evo = Math.min(DYE_EVO_TICKS, dyeEvoLevel(d.id));
    return `<button type="button" class="dye-node" data-dye-node="${dyeIdx}"
      style="--dc:${d.color};--x:${x.toFixed(2)}%;--evo:${evo}"
      title="${d.name} · ${d.wavelength} · ${d.effect}">
      <span class="dye-node-wl">${wl}</span>
      <span class="dye-node-dot"></span>
      <span class="dye-node-evo"></span>
    </button>`;
  }).join('');

  content.innerHTML = `<div class="dye-bench">
    <div class="dye-slots">
      <button type="button" class="dye-slot" data-dye-slot="primary" title="选中主染料槽"><b>主</b><i></i><span></span></button>
      <button type="button" class="dye-slot" data-dye-slot="secondary" title="选中副染料槽"><b>副</b><i></i><span></span></button>
      <span class="dye-slot-note">本局进化</span>
    </div>
    <div class="dye-spectrum">
      <span class="dye-spectrum-band"></span>
      ${nodes}
    </div>
    <div class="dye-mix">
      <i class="dye-mix-swatch"></i>
      <span class="dye-mix-body"><b class="dye-mix-name"></b><span class="dye-mix-fx"></span></span>
      <span class="dye-mix-badge"></span>
      <span class="dye-mix-evo"><b></b><span></span></span>
    </div>
  </div>`;

  const chips = Array.from(content.querySelectorAll<HTMLElement>('[data-dye-slot]'));
  const nodeEls = Array.from(content.querySelectorAll<HTMLElement>('[data-dye-node]'));
  const mix = content.querySelector<HTMLElement>('.dye-mix');
  const mixName = mix?.querySelector<HTMLElement>('.dye-mix-name') ?? null;
  const mixFx = mix?.querySelector<HTMLElement>('.dye-mix-fx') ?? null;
  const mixBadge = mix?.querySelector<HTMLElement>('.dye-mix-badge') ?? null;
  const mixEvoMult = mix?.querySelector<HTMLElement>('.dye-mix-evo > b') ?? null;
  const mixEvoLv = mix?.querySelector<HTMLElement>('.dye-mix-evo > span') ?? null;

  /** 只更新高亮 / 文案 / 刻度，不重建 DOM（重建会打断 :active 与动画）。 */
  const update = (): void => {
    const p = dyes[dyePrimaryIdx];
    const s = dyes[dyeSecondaryIdx];
    const preview = getMixPreview(p.id, s.id);
    const special = tryMix(p.id, s.id) !== null;

    chips.forEach((chip) => {
      const kind: 'primary' | 'secondary' = chip.dataset.dyeSlot === 'secondary' ? 'secondary' : 'primary';
      const dye = kind === 'primary' ? p : s;
      chip.classList.toggle('is-active', dyeSlot === kind);
      chip.style.setProperty('--dc', dye.color);
      const label = chip.querySelector('span');
      if (label) label.textContent = dye.name;
    });

    nodeEls.forEach((el) => {
      const idx = Number(el.dataset.dyeNode);
      el.classList.toggle('is-primary', idx === dyePrimaryIdx);
      el.classList.toggle('is-secondary', idx === dyeSecondaryIdx);
      el.style.setProperty('--evo', String(Math.min(DYE_EVO_TICKS, dyeEvoLevel(dyes[idx]?.id ?? ''))));
    });

    if (mix) mix.style.setProperty('--dc', preview.color);
    if (mixName) mixName.textContent = preview.name;
    // 「· 特殊配方 / · 通用混色」这类尾巴交给角标，正文只留效果本身
    if (mixFx) mixFx.textContent = preview.effect.replace(/\s*·\s*(特殊配方|通用混色)$/, '');
    if (mixBadge) {
      mixBadge.textContent = special ? '特殊配方' : '通用混色';
      mixBadge.dataset.kind = special ? 'special' : 'generic';
    }
    if (mixEvoMult) mixEvoMult.textContent = `×${dyeEvoMult(p.id).toFixed(1)}`;
    if (mixEvoLv) mixEvoLv.textContent = `Lv.${dyeEvoLevel(p.id)}`;
  };

  chips.forEach((chip) => {
    chip.addEventListener('click', () => {
      dyeSlot = chip.dataset.dyeSlot === 'secondary' ? 'secondary' : 'primary';
      uiSfx('toggle');
      update();
    });
  });

  nodeEls.forEach((el) => {
    el.addEventListener('click', () => {
      const idx = Number(el.dataset.dyeNode);
      if (!Number.isFinite(idx)) return;
      if (dyeSlot === 'primary') dyePrimaryIdx = idx;
      else dyeSecondaryIdx = idx;
      uiSfx('toggle');
      applyDyeState(); // 实时应用
      update();
      el.classList.remove('pop');
      void el.offsetWidth; // 重排一次让动画能重播
      el.classList.add('pop');
    });
  });

  update();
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
    // 遗物效果描述同样标出特殊名词（与祝福卡一致）
    const effect = linkKeywords(getRelicEffect(def, level).description);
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
      const pct = ((level + 1) / 3) * 100;
      // 等级轨道 + 数值 + 升级动作全部压在同一行：
      // 早前升级独占卡片底栏，12 张卡就重复 12 条「升级 · 15 样本」横线，
      // 是全页最吵的一层（用户 m06529「布局混乱」）。
      html += `<span class="relic-effect">${effect}</span>`;
      html += '<span class="relic-foot">';
      html += `<span class="relic-progress"><i style="width:${pct}%"></i></span>`;
      html += `<span class="relic-level">Lv.${level + 1}</span>`;
      if (canUpgrade) {
        const cost = relicUpgradeCost(level);
        const afford = profileState.samples >= cost;
        // 拆成「符号 + 代价」两段：窄卡（横屏六列）只留符号，省出横向空间
        html += `<span class="relic-upgrade${afford ? '' : ' disabled'}" data-relic-upgrade="${def.id}" title="升级 · ${cost} 样本"><i class="up-sign">+</i><span class="up-cost">${cost}</span></span>`;
      }
      html += '</span>';
    } else {
      const pct = Math.min(100, progressFor(def, progress));
      html += `<span class="relic-effect">${def.unlock.label}</span>`;
      html += '<span class="relic-foot">';
      html += `<span class="relic-progress"><i style="width:${pct}%"></i></span>`;
      html += `<span class="relic-level">${Math.round(pct)}%</span>`;
      html += '</span>';
    }
    html += '</span>';
    html += '</button>';
  });
  html += '</div>';
  const gridTop = content.querySelector('.relic-grid')?.scrollTop ?? 0;
  content.innerHTML = html;
  const grid = content.querySelector('.relic-grid');
  if (grid && gridTop) grid.scrollTop = gridTop;

  // 事件绑定：激活/放下 + 升级
  content.querySelectorAll<HTMLButtonElement>('[data-relic-activate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.relicActivate ?? '';
      const def = relicDefs.find((r) => r.id === id);
      if (!def || !isRelicUnlocked(def, profileState.progress)) return;
      selectedRelicId = id;
      void toggleRelic(id).then((ok) => {
        if (!ok) uiSfx('deny'); // 槽位已满 / 未解锁
        renderRelicPanel();
      });
    });
  });
  content.querySelectorAll<HTMLElement>('[data-relic-upgrade]').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation(); // 不触发卡片的激活/放下
      const id = btn.dataset.relicUpgrade ?? '';
      if (upgradeRelic(id)) {
        uiSfx('upgrade');
      } else {
        uiSfx('deny');
      }
      renderRelicPanel();
    });
  });
}

/**
 * 武器架（§7）：展示两把武器的等级与形态。
 * 形态必须满级才可选 —— 未满级时以锁定提示显示，避免玩家以为"选了没生效"。
 */
function renderWeaponPanel(upgradedId?: string): void {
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
      ${weaponPreview(weapon.id, level, upgradedId === weapon.id)}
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
        uiSfx('panel-open-ui');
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
        uiSfx('upgrade');
        renderWeaponPanel(id);
      } else {
        uiSfx('deny');
      }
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

/**
 * 装备库的「脏标记」。视图本身用 GearView 增量 patch（见 src/ui/gearView.ts）：
 * 这里只负责把变更合并成一次 patch —— 一帧内改多处（购买 + 携带）也只重排一次，
 * 避免以前「每个动作都整块重建 200+ 节点」的写法。
 */
const gearRevision = signal(0);
let gearView: GearView | null = null;

function patchGearPanel(): void {
  const content = element<HTMLElement>('gear-list-content');
  if (!content) return;
  if (!gearView) {
    gearView = new GearView(content, {
      onFilter: (id) => {
        gearSlotFilter = id;
        uiSfx('panel-open-ui');
        renderGearPanel();
      },
      onBuy: (id) => {
        if (buyGear(id)) uiSfx('confirm');
        else uiSfx('deny');
        renderGearPanel();
      },
      onEquip: (slot, id) => {
        toggleGearSlot(slot, id);
        uiSfx('panel-open-ui');
        renderGearPanel();
      },
      onUnequip: (slot) => {
        unequipGearSlot(slot);
        uiSfx('panel-open-ui');
        renderGearPanel();
      }
    });
  }
  gearView.update(buildGearSnapshot(resolveGearFilter()));
}

gearRevision.sub(patchGearPanel);

/** 移动端默认只看一个槽位；桌面默认「全部」。 */
function resolveGearFilter(): GearSlot | 'all' {
  if (gearSlotFilter === null) {
    gearSlotFilter = window.matchMedia?.('(max-width: 600px)').matches ? 'armor' : 'all';
  }
  return gearSlotFilter;
}

/**
 * 装备库重渲染入口（打开面板、购买、携带、卸下、切筛选都走这里）。
 *
 * 语义是「**标记脏 + 立刻冲刷**」：冲刷是同步的，所以打开面板那一帧内容就已经在，
 * 不会出现「面板先空一帧再填」的闪动；而同一帧内多次标记只会 patch 一次。
 */
function renderGearPanel(): void {
  gearRevision.update((n) => n + 1);
  flushSignals();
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
 * backdrop-filter 在开启动画的每一帧都对全屏战斗画面重跑高斯模糊
 * （真机 1080×2400 双 pass），是面板弹出卡顿的根因。这里给每个面板挂
 * animationstart/animationend：动画进行中加 .is-anim（CSS 侧禁 backdrop、
 * 加深底色兜底），结束后恢复磨砂。静态期的磨砂观感不变。
 *
 * 动画名匹配按动效系统的命名走（`cr-{fade,rise,pop}-{in,out}`，见 src/ui/motion.ts），
 * 不再逐个列具体 keyframe —— 统一之后新增一族动画不必回来改这里。
 */
export function attachPanelBackdropGate(): void {
  if (window.__panelBackdropGate) return;
  window.__panelBackdropGate = true;
  document.addEventListener('animationstart', (e) => {
    const t = e.target as HTMLElement | null;
    if (t && t.classList && (t.classList.contains('ui-panel') || t.classList.contains('event-panel')
      || t.classList.contains('report-panel') || t.classList.contains('upgrade-card'))
      && /^cr-(fade|rise|pop)-(in|out)$/.test(e.animationName)) {
      t.classList.add('is-anim');
    }
  });
  document.addEventListener('animationend', (e) => {
    const t = e.target as HTMLElement | null;
    if (t && t.classList && /^cr-(fade|rise|pop)-(in|out)$/.test(e.animationName)) {
      t.classList.remove('is-anim');
    }
  });
}

/**
 * UI 音效宿主（用户 m07910 第 4 条「大厅各个 UI 面板没有实现音效覆盖」）。
 *
 * 真因不是漏配音，而是**根本没装配**：`main.ts` 在 `new Phaser.Game()` 之后
 * 立刻 `mountMenuUi(game)`，那时场景还没启动，`game.scene.getScenes(true)[0]`
 * 是 undefined，于是整块 `new AudioDirector / setUiSoundSink / attachUiSoundLayer`
 * 被跳过，`sink` 永远是 null → `uiSfx()` 第一行就 return，全大厅静音。
 *
 * 现在改成惰性装配：sink 与委托层无条件挂上，真正要发声的那一刻才去找宿主场景。
 * 优先级 UIScene（大厅与战斗都在跑，HUD 就挂在它上面）→ 任一运行中场景。
 * 首次真实手势再补一次 `unlock()`：移动端 WebView 的 AudioContext 只在手势里 resume，
 * 页面加载期的那次 unlock 一律无效（用户 2026-11-20「移动设备仍未听见音效」）。
 */
function ensureUiAudio(): void {
  const game = uiGame;
  if (!game || uiAudio) return;
  const running = game.scene.getScenes(true);
  const host = running.find((s) => s.scene.key === 'UIScene') ?? running[0];
  if (!host) return;
  uiAudio = new AudioDirector({ scene: host, maxVoices: 8 });
  uiAudio.unlock();
}

export function mountMenuUi(game: Phaser.Game): void {
  // 把面板的关闭态从 `hidden`（display:none）换成 `is-closed`（visibility 隐藏）：
  // 布局在这里算一次并一直有效，之后每次打开都不再付首次布局的 183~233ms。
  adoptLayoutHiding(document);
  attachPanelBackdropGate();
  attachRenderGate(game);
  uiGame = game;
  // 全局 UI 音效：显式按键 + 委托层的兜底（见 src/ui/uiSound.ts）。
  // `now` 显式传墙钟：宿主场景一旦停走（进战斗后 LobbyScene 被 stop），
  // `scene.time.now` 会冻结，分配器的声部到期判定与 dedupe 就永久命中。
  setUiSoundSink({
    play: (options) => {
      ensureUiAudio();
      return uiAudio ? uiAudio.play(options, performance.now()) : false;
    },
    unlock: () => {
      ensureUiAudio();
      uiAudio?.unlock();
    }
  });
  attachUiSoundLayer();
  const unlockOnGesture = (): void => {
    ensureUiAudio();
    uiAudio?.unlock();
  };
  document.addEventListener('pointerdown', unlockOnGesture, { passive: true });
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
    uiSfx('panel-open-ui'); // 面板打开
    disarmClearData();
    showPanel('settings-panel');
    renderSettings();
  });
  element<HTMLButtonElement>('back-home')?.addEventListener('click', () => {
    closePanel('settings-panel');
  });
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      uiSfx('alert'); // 标签切换（源：di=切换）
      disarmClearData();
      activeTab = (button.dataset.tab ?? '画面') as Tab;
      renderSettings();
    });
  });
  // 染色工作台
  element<HTMLButtonElement>('open-dye-workbench')?.addEventListener('click', () => {
    uiSfx('panel-open-ui'); // 面板打开
    showPanel('dye-panel');
    renderDyeWorkbench();
  });
  element<HTMLButtonElement>('dye-back')?.addEventListener('click', () => {
    uiSfx('collapse'); // 面板收起
    closePanel('dye-panel');
  });
  // 遗物展示柜
  element<HTMLButtonElement>('open-relic-panel')?.addEventListener('click', () => {
    uiSfx('panel-open-ui'); // 面板打开
    showPanel('relic-panel');
    renderRelicPanel();
  });
  element<HTMLButtonElement>('relic-back')?.addEventListener('click', () => {
    uiSfx('collapse'); // 面板收起
    closePanel('relic-panel');
  });
  // 武器架
  element<HTMLButtonElement>('open-weapon-panel')?.addEventListener('click', () => {
    uiSfx('panel-open-ui'); // 面板打开
    showPanel('weapon-panel');
    renderWeaponPanel();
  });
  element<HTMLButtonElement>('weapon-back')?.addEventListener('click', () => {
    uiSfx('collapse'); // 面板收起
    closePanel('weapon-panel');
  });
  // 装备库（搜打撤局外经济）
  element<HTMLButtonElement>('open-gear-panel')?.addEventListener('click', () => {
    uiSfx('panel-open-ui'); // 面板打开
    showPanel('gear-panel');
    renderGearPanel();
  });
  element<HTMLButtonElement>('gear-back')?.addEventListener('click', () => {
    uiSfx('collapse'); // 面板收起
    closePanel('gear-panel');
  });
  if (!mobile) {
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        // 显式判空，避免缺失节点（尚未挂载/已移除）被可选链吞成「已打开」而吃掉 Esc；
        // 开放/退场判据复用 renderGate 的共享谓词，Esc 顺序仍由 PANEL_IDS 决定。
        const openPanel = PANEL_IDS.find((id) => {
          const el = element<HTMLElement>(id);
          return !!el && isPanelOpen(el);
        });
        if (openPanel) closePanel(openPanel);
        return;
      }
      // ←/→ 的画面质量循环只在设置面板真正开放时生效：与 Esc 同一判据（元素存在且
      // 非 hidden、非 is-exiting），退场中或节点缺失都不得继续改画质。
      const settingsPanel = element<HTMLElement>('settings-panel');
      if (!settingsPanel || !isPanelOpen(settingsPanel)) return;
      if (event.key === 'ArrowLeft') cycleQuality(-1);
      if (event.key === 'ArrowRight') cycleQuality(1);
    });
  }
  renderSettings();
}

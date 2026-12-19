/**
 * HTML UI 预览页（`npm run ui:preview` → 打开 /ui-preview.html）。
 *
 * ## 为什么要有它
 *
 * 用户 2026-12-12：「把当前统一管理的 HTML UI 做成方便修改和实时预览的形式，我想手动美化」。
 *
 * 现状是：所有面板的**标记**在 index.html 里，**样式**在 src/ui/styles/*.css 里。
 * 改样式本来就能热更新，但游戏里一次只看得到一个面板，而且要点进对局才看得到战斗遮罩——
 * 调一版视觉要在「大厅 → 设置 → 关掉 → 开对局 → 打三张卡」之间来回跳，效率极低。
 *
 * 这个页面做的事：
 *  1. 直接 `fetch('/index.html')` 把**真实标记**搬过来（不复制一份，避免预览与游戏漂移）；
 *  2. 按 `uiRegistry` 的登记表列出每个表面，点一下就把它按真实开合方式打开；
 *  3. 提供视口预设（桌面 / 横屏手机 / 小屏横屏）与术语提示样例，方便按断点调样式。
 *
 * 视口预设**只给横屏**：本作强制横屏（AndroidManifest `screenOrientation="userLandscape"`，
 * 且 `Menu.ts` 会 `screen.orientation.lock('landscape')`），竖屏适配已按用户要求删除。
 *
 * 它只跑在 dev server 上：`vite build` 的入口仍是 index.html，这个页面不会进包。
 */
import '../styles/index';
import './preview.css';
import { UI_SURFACES } from '../uiRegistry';
import { KEYWORDS } from '../../game/data/keywords';
import { bindKeywordTooltip } from '../keywordTooltip';

const root = document.getElementById('preview-root')!;

const PANEL_CLASS = 'ui-panel';
const SHELL_IDS = new Set(UI_SURFACES.map((s) => s.id));

/** 从 index.html 搬真实标记：只取登记过的表面（面板 / 遮罩 / 过场）与其内容容器。 */
async function importMarkup(): Promise<void> {
  const html = await fetch('/index.html').then((r) => r.text());
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const stage = document.createElement('div');
  stage.id = 'preview-stage';
  for (const el of Array.from(doc.body.querySelectorAll<HTMLElement>('[id]'))) {
    if (!SHELL_IDS.has(el.id) && !el.id.startsWith('preview-')) continue;
    if (el.closest('#preview-stage')) continue;
    // 只搬顶层表面：嵌套的容器（status-panel-body 之类）跟着父节点走
    if (Array.from(SHELL_IDS).some((id) => el.closest(`#${id}`) && el.id !== id)) continue;
    stage.append(el.cloneNode(true));
  }
  root.append(stage);
}

function buildToolbar(): void {
  const bar = document.createElement('aside');
  bar.id = 'preview-bar';
  bar.innerHTML = `
    <h1>UI 预览</h1>
    <p class="hint">改 <code>src/ui/styles/*.css</code> 保存即可热更新。点名字切换表面。</p>
    <div class="group" data-role="surfaces"></div>
    <div class="group">
      <b>视口</b>
      <div class="row">
        <button data-view="1600x900">桌面 1600×900</button>
        <button data-view="1280x720">横屏 1280×720</button>
        <button data-view="844x390">横屏手机 844×390</button>
        <button data-view="640x360">小屏横屏 640×360</button>
        <button data-view="full">铺满</button>
      </div>
    </div>
    <div class="group">
      <b>术语提示样例</b>
      <div id="preview-kw-demo"></div>
    </div>`;

  const surfaces = bar.querySelector('[data-role="surfaces"]')!;
  for (const surface of UI_SURFACES) {
    const btn = document.createElement('button');
    btn.dataset.surface = surface.id;
    btn.textContent = `${surface.id} · ${surface.kind}`;
    btn.title = surface.note ?? '';
    btn.addEventListener('click', () => showSurface(surface.id));
    surfaces.append(btn);
  }

  for (const btn of Array.from(bar.querySelectorAll<HTMLButtonElement>('[data-view]'))) {
    btn.addEventListener('click', () => setViewport(btn.dataset.view ?? 'full'));
  }

  // 术语提示样例：用真实词典渲染，方便调 .kw / #kw-tooltip 的观感
  const demo = bar.querySelector('#preview-kw-demo') as HTMLElement;
  const sample = document.createElement('p');
  sample.innerHTML = KEYWORDS.slice(0, 6)
    .map((k) => `<span class="kw" data-kw="${k.id}" tabindex="0">${k.name}</span>`)
    .join(' · ');
  demo.append(sample);

  root.prepend(bar);
  bindKeywordTooltip(
    document.body,
    new Map(KEYWORDS.map((k) => [k.id, { name: k.name, detail: k.detail }]))
  );
}

/** 按真实开合方式显示一个表面：面板走 `.is-closed`，遮罩走 `.show`，过场层用 `hidden`。 */
function showSurface(id: string): void {
  for (const surface of UI_SURFACES) {
    const el = document.getElementById(surface.id);
    if (!el) continue;
    const on = surface.id === id;
    if (surface.hiding === 'class') {
      el.classList.toggle('is-closed', !on);
      el.removeAttribute('hidden');
    } else if (surface.hiding === 'show-class') {
      el.classList.toggle('show', on);
      if (on) el.removeAttribute('hidden');
    } else {
      // 过场层（开场黑幕/开始画面/幕帘）：游戏里由动效驱动，预览页只在被选中时显示，
      // 否则一进预览页就被开场黑幕糊住，什么都调不了。
      // 注意不能用 `hidden`：这些层自己的 CSS 写了 display:flex，会盖过 UA 的 [hidden] 规则。
      el.style.display = on ? '' : 'none';
      el.removeAttribute('hidden');
    }
    if (el.classList.contains(PANEL_CLASS)) el.setAttribute('aria-hidden', on ? 'false' : 'true');
  }
  for (const btn of Array.from(document.querySelectorAll<HTMLElement>('[data-surface]'))) {
    btn.classList.toggle('on', btn.dataset.surface === id);
  }
}

function setViewport(preset: string): void {
  const stage = document.getElementById('preview-stage');
  if (!stage) return;
  if (preset === 'full') {
    stage.style.width = '';
    stage.style.height = '';
    stage.style.transform = '';
    return;
  }
  const [w, h] = preset.split('x').map(Number);
  stage.style.width = `${w}px`;
  stage.style.height = `${h}px`;
  stage.style.transform = '';
  stage.style.overflow = 'hidden';
}

/**
 * 给「内容由视图模块填充」的容器塞一份样例，否则预览页只能看到空壳，
 * 没法判断间距、行高、换行这些真正要调的东西。
 *
 * 这里不复制游戏里的渲染逻辑（那样会漂移）：卡片用**真实的 UpgradePanelView**渲染，
 * 其余容器用少量代表性节点，够看清排版即可。
 */
function fillSamples(): void {
  const statusBody = document.getElementById('status-panel-body');
  if (statusBody && !statusBody.children.length) {
    statusBody.innerHTML = `
      <div class="status-hero"><b>3</b><span>价电子</span></div>
      <div class="inv"><div class="inv-slot"><span class="inv-icon">◈</span><span class="inv-name">钛合金护板</span><span class="inv-val">+12</span></div>
      <div class="inv-slot"><span class="inv-icon">◈</span><span class="inv-name">铂催化剂</span><span class="inv-val">+8%</span></div></div>
      <div class="status-row"><span class="k">温度</span><span class="v">62°</span></div>
      <div class="status-row"><span class="k">护盾</span><span class="v">7 / 10</span></div>`;
  }
  const reportBody = document.getElementById('report-panel');
  if (reportBody && !reportBody.children.length) {
    reportBody.innerHTML = `
      <div class="report-hero"><b>1,240</b><span>总得分</span></div>
      <div class="report-row"><span>抵达核心</span><b>3</b></div>
      <div class="report-row"><span>样本</span><b>86</b></div>`;
  }
  const eventOptions = document.getElementById('event-options');
  if (eventOptions && !eventOptions.children.length) {
    eventOptions.innerHTML = `
      <button class="event-option" data-key="1"><span class="event-option-title">用 1 颗自由电子换取样本</span><span class="event-option-desc">代价：自由电子 −1</span></button>
      <button class="event-option" data-key="2"><span class="event-option-title">直接离开</span><span class="event-option-desc">没有代价，也没有收益</span></button>`;
  }
  const dyeBody = document.getElementById('dye-workbench-content');
  if (dyeBody && !dyeBody.children.length) {
    // 光谱带是纯 CSS（横轴，本作只做横屏）：塞一个空壳就能调渐变与刻度
    dyeBody.innerHTML = `
      <div class="dye-spectrum">
        <div class="dye-spectrum-band"></div>
        <span class="dye-spectrum-cap cap-ir">红外</span>
        <span class="dye-spectrum-cap cap-uv">紫外</span>
      </div>`;
  }
  const cards = document.getElementById('upgrade-cards');
  if (cards && !cards.children.length) {
    cards.innerHTML = `
      <button class="upgrade-card" data-index="0"><div class="card-icon">◉</div><div class="card-name"><span class="card-name-text">过载打击</span> <span class="card-level">Lv.1</span></div>
        <div class="card-rarity" style="background:#67e8f9;color:#06111d">普通</div>
        <div class="card-desc">氧化攻击获得 <span class="kw" data-kw="pressure" tabindex="0">压制压力</span> 1 × 35%</div>
        <div class="card-slot-icon"><span class="card-slot-glyph">⚔</span><span class="card-slot-name">攻击</span></div></button>`;
  }
}

async function main(): Promise<void> {
  await importMarkup();
  fillSamples();
  buildToolbar();
  const first = UI_SURFACES.find((s) => s.kind === 'panel');
  if (first) showSurface(first.id);
}

void main();

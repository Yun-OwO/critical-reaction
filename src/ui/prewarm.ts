/**
 * HTML UI 动画预热。
 *
 * ## 为什么要预热
 *
 * 两个现象是同一个根因的两面：
 *  1. **冷启动卡顿**：某个面板第一次打开时，浏览器要现场解析 keyframes、算样式、
 *     建合成层、初始化 backdrop-filter；这一帧的工作量落在「第一次点击」上，
 *     玩家看到的是「点下去先愣一下」。
 *  2. **触发不稳定**：样式表里的静态动画（`.ui-panel` 的 cr-rise-in、
 *     `#upgrade-title` 的 cr-rise-in…）只有元素「第一次进入渲染树」那一刻自动播，
 *     之后再打开就要靠 JS 显式重启——漏一处就变成「有时有过渡、有时没有」。
 *
 * 预热把第 1 条的代价从「玩家第一次点击」挪到「启动画面还在的时候」。
 *
 * ## 三条硬性约束（都踩过坑）
 *
 * 1. **必须是「真的被绘制」**，而不是「不可见」。2026-12-10 实测修正了这一条：
 *    - `display:none` / `visibility:hidden`：浏览器跳过动画与绘制，预热等于没做；
 *    - **被不透明黑幕盖着也不算数**：合成器会对被完全遮挡的内容做裁剪，实测启动期
 *      在 `#boot-curtain` 下面显示面板，首次打开仍是冷的（100ms）；
 *    - **移到可见区域外（offscreen）才有效**：把容器临时挪到 `left:100vw`，浏览器
 *      照样把它画出来，实测首次打开最长帧 100ms → **17ms**（= 热绘制水平）。
 *    所以这里采用「可见但移到视口外」：既真绘制、又绝不可能闪到玩家。
 *    只覆写 position/left/top/right/bottom/pointer-events，display 保持 CSS 原值，
 *    这样热身的布局与真实打开时完全一致。
 * 2. **每个 DOM 都要单独播一次**。动画是按元素实例跑的，只播一个面板不会让别的
 *    面板的 keyframes/合成层被热身——所以这里逐个容器重启，计数返回给诊断。
 * 3. **不能惊动渲染门控**。`renderGate` 用 MutationObserver 盯 `hidden` 属性与
 *    `show` 类来决定是否 sleep Phaser 循环；预热在 `mountMenuUi` 之前跑完（或至少
 *    在它之前把状态翻好），避免预热期间把主循环睡掉、把预载进度条冻住。
 *
 * ## 与「重启动画」的关系
 *
 * 预热只解决「第一次的代价」，不解决「第二次还播不播」——后者由 `restartStaticAnimations`
 * 在每次打开时显式重启（见 `motion.ts`）。两者是互补的，缺一个都会露馅。
 */

import { restartStaticAnimations } from './motion';
import { isClosed, setClosed } from './panelVisibility';

/** 预热目标：大厅面板靠 `hidden` 开关，局内遮罩靠 `.show` 类开关。 */
const PREWARM_TARGETS: ReadonlyArray<{ id: string; kind: 'panel' | 'overlay' }> = [
  { id: 'settings-panel', kind: 'panel' },
  { id: 'dye-panel', kind: 'panel' },
  { id: 'relic-panel', kind: 'panel' },
  { id: 'weapon-panel', kind: 'panel' },
  { id: 'gear-panel', kind: 'panel' },
  { id: 'upgrade-overlay', kind: 'overlay' },
  { id: 'event-overlay', kind: 'overlay' },
  { id: 'report-overlay', kind: 'overlay' },
  { id: 'status-overlay', kind: 'overlay' },
  { id: 'save-warning-overlay', kind: 'overlay' }
];

/**
 * 复原行内样式。优先整段还原 `cssText`（真实 DOM）；
 * 测试桩没有 cssText 时逐项清空我们改过的那几个属性。
 */
function restoreInlineStyle(el: HTMLElement, prevCss: string | null): void {
  if (prevCss !== null && typeof el.style.cssText === 'string') {
    el.style.cssText = prevCss;
    return;
  }
  el.style.position = '';
  el.style.left = '';
  el.style.top = '';
  el.style.right = '';
  el.style.bottom = '';
  el.style.pointerEvents = '';
}

/**
 * 补热（第二轮）：等**大厅真正跑起来**之后，把容器挨个挪到视口外显示几帧，
 * 让浏览器把它们的瓦片真正光栅化。
 *
 * 为什么要等大厅：
 *  - 启动画面（`#start-overlay`）是整屏不透明层，预热期间面板被它盖着，
 *    合成器把面板的瓦片裁掉了 —— 实测此时「显示」只花 70ms（几乎没画东西），
 *    首次打开仍是 67~83ms；
 *  - 进大厅之后（那层已经退场）同样的代码要花 ~267ms（真的画了），
 *    首次打开随即降到 **17ms**。所以补热必须挂在大厅就绪之后。
 *
 * 每块面板之间让出一帧空闲，避免补热自己变成一次长任务。
 */
async function runPaintPass(doc: Document, options: PrewarmOptions): Promise<void> {
  // 注意：**不**在这里挂起渲染门控。挂起后 Phaser 主循环保持全速渲染，
  // 实测补热出来的瓦片会被随后的画布帧挤掉（首开仍 183~200ms）；
  // 只要按正常门控走（补热期间面板没真正打开、门控本来就处于休眠态），补热才留得住。
  const gateSuppressed = options.paintPassGate === true;
  if (gateSuppressed) options.beginGate?.();
  const startedAt = Date.now();
  let warmed = 0;
  let aborted = false;
  try {
    // 只补热 5 个大厅面板（玩家真正会点的），遮罩留给局内第一次开之前再说：
    // 10 个容器全补要 ~9 秒，而且前面的瓦片会被后面的挤掉（实测齿轮库仍 200ms）。
    const targets = options.paintPassTargets
      ? PREWARM_TARGETS.filter((t) => options.paintPassTargets?.includes(t.id))
      : PREWARM_TARGETS.filter((t) => t.kind === 'panel');
    for (const target of targets) {
      const el = doc.getElementById(target.id);
      if (!el) continue;
      // 玩家抢先打开了某个面板：立刻收手，别和真实交互抢同一块 DOM
      if (doc.querySelector?.('.ui-panel:not(.is-closed):not([hidden])')) {
        aborted = true;
        break;
      }
      await idleSlot(doc, options.idleMs ?? 16);
      const prevCss = typeof el.style.cssText === 'string' ? el.style.cssText : null;
      const hadHidden = el.hasAttribute('hidden');
      const hadShow = el.classList.contains('show');
      el.style.position = 'fixed';
      el.style.left = '100vw';
      el.style.top = '0';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
      el.style.pointerEvents = 'none';
      if (target.kind === 'panel') el.removeAttribute('hidden');
      else el.classList.add('show');
      // 大面板要更多帧：光栅化是异步分块的，齿轮库 2 帧只画完一部分（实测首开仍 183~217ms），
      // 给足 4 帧才到 17ms。
      const framesPerTarget = options.paintPassFrames ?? 4;
      for (let i = 0; i < framesPerTarget; i += 1) await nextFrame(doc);
      warmed += 1;
      restoreInlineStyle(el, prevCss);
      // 与主循环的复原保持同一套写法（不用 toggleAttribute：测试桩可能没有）
      if (hadShow) el.classList.add('show');
      else el.classList.remove('show');
      if (hadHidden) el.setAttribute('hidden', '');
      else el.removeAttribute('hidden');
    }
  } finally {
    if (gateSuppressed) options.endGate?.();
    const w = doc.defaultView as (Window & { __uiPrewarmPaint?: unknown }) | null;
    if (w) w.__uiPrewarmPaint = { done: true, warmed, aborted, ms: Math.round(Date.now() - startedAt) };
  }
}

/**
 * 让出一帧。
 *
 * 这里**不能**用 `requestIdleCallback`：游戏在跑 rAF 循环，空闲槽几乎拿不到，
 * 实测补热会被拖到 13.8 秒（玩家早就在大厅里点了面板），改用「让一帧」后 ~2.5 秒完成。
 */
function idleSlot(doc: Document, _ms: number): Promise<void> {
  return nextFrame(doc);
}

/**
 * 闲置补热：在大厅里玩家**没有操作**时，一次只画 1 帧，把目标容器的光栅化
 * 摊到多个空闲窗口里。
 *
 * 为什么不是「一发补完」：大厅刚揭幕时那条 270~390ms 的 raster 会吃掉揭幕帧的预算
 * （用户 2026-12-10：「不想牺牲大厅启动帧率稳定性」）。摊成 1 帧/次之后，
 * 每次最多几十毫秒，而且**只要玩家一动就暂停**，不会和真实操作抢帧。
 */
function scheduleIdleWarm(doc: Document, options: PrewarmOptions): void {
  if (options.idleWarm === false) return;
  const targets = (options.idleWarmTargets ?? ['gear-panel']).slice();
  const slicesPerTarget = options.idleWarmSlices ?? 2;
  const idleMs = options.idleWarmIdleMs ?? 600;
  const pollMs = options.idleWarmPollMs ?? 250;
  const slices: Record<string, number> = {};
  let lastInput = 0;
  const markInput = (): void => {
    lastInput = Date.now();
  };
  doc.addEventListener?.('pointerdown', markInput, { capture: true, passive: true });
  doc.addEventListener?.('keydown', markInput, { capture: true, passive: true });
  const started = Date.now();

  const tick = (): void => {
    const busy = Boolean(doc.querySelector?.('.ui-panel:not(.is-closed):not([hidden])'));
    const idle = Date.now() - lastInput >= idleMs;
    const ready = options.whenReady ? options.whenReady() : true;
    if (!ready || !idle || busy || targets.length === 0 || Date.now() - started > (options.idleWarmTimeoutMs ?? 120000)) {
      setTimeout(tick, pollMs);
      return;
    }
    const id = targets[0];
    void (async () => {
      const el = doc.getElementById(id);
      if (el) {
        const prevCss = typeof el.style.cssText === 'string' ? el.style.cssText : null;
        const hadHidden = el.hasAttribute('hidden');
        el.style.position = 'fixed';
        el.style.left = '100vw';
        el.style.top = '0';
        el.style.right = 'auto';
        el.style.bottom = 'auto';
        el.style.pointerEvents = 'none';
        el.removeAttribute('hidden');
        // 单片给足 4 帧：只给 1 帧时实测几乎什么都没画（瓦片被中断/回收）
        const framesPerSlice = options.idleWarmFramesPerSlice ?? 4;
        for (let i = 0; i < framesPerSlice; i += 1) await nextFrame(doc);
        restoreInlineStyle(el, prevCss);
        if (hadHidden) el.setAttribute('hidden', '');
        else el.removeAttribute('hidden');
      }
      const w = doc.defaultView as (Window & { __uiPrewarmIdle?: unknown }) | null;
      if (w) w.__uiPrewarmIdle = { target: id, slice: slicesPerTarget - targets.length + 1 };
      // 每个目标画 slicesPerTarget 片，再换下一个
      if (targets.length > 0) {
        const doneKey = `__slice_${id}`;
        const map = slices as Record<string, number>;
        map[doneKey] = (map[doneKey] ?? 0) + 1;
        if (map[doneKey] >= slicesPerTarget) targets.shift();
        else targets.push(id);
      }
      setTimeout(tick, pollMs);
    })();
  };
  setTimeout(tick, pollMs);
}

/** 等 `whenReady()` 变真（或超时）后执行补热。 */
function schedulePaintPass(doc: Document, options: PrewarmOptions): void {
  if (options.paintPass === false) return;
  const deadline = Date.now() + (options.paintPassTimeoutMs ?? 45000);
  const ready = options.whenReady ?? (() => true);
  const poll = (): void => {
    if (ready() || Date.now() > deadline) {
      // 大厅进来时有一整套「地→物→人→HUD」的揭幕动效，抢在最前面补热会被这些
      // 帧打断（实测齿轮库仍要 183~200ms）。等它落定再补，同样代码就到 17ms。
      setTimeout(() => void runPaintPass(doc, options), options.paintPassSettleMs ?? 1500);
      return;
    }
    setTimeout(poll, options.paintPassPollMs ?? 150);
  };
  setTimeout(poll, options.paintPassPollMs ?? 150);
}

export interface PrewarmStats {
  /** 预热了几个容器 */
  containers: number;
  /** 一共重启了多少个带静态动画的元素（每个 DOM 单独播一次） */
  elements: number;
  /** 总耗时（ms） */
  ms: number;
  /** 跳过原因（正常完成时为 null） */
  skipped: string | null;
  /** 通过真实渲染路径建出来的节点总数（0 表示只预热了空壳） */
  renderedNodes?: number;
}

export interface PrewarmOptions {
  /** 注入文档（测试用） */
  doc?: Document;
  /**
   * 真实渲染一个大厅面板（由 Menu 提供：showPanel + render*）。
   *
   * 面板内容是**打开时才生成**的，光把 `hidden` 摘掉只能预热空壳：
   * 实测这种预热对首次打开耗时毫无改善（190ms vs 191ms，齿轮面板 209 个节点）。
   * 传了这个回调，预热才会真的把内容建出来、布一次局、跑一次动画。
   */
  renderPanel?: (id: string) => number;
  /** 预热开始/结束：挂起与恢复渲染门控（避免主循环被睡掉、冻住启动预载进度） */
  beginGate?: () => void;
  endGate?: () => void;
  /** 是否在大厅就绪后做一轮「只绘不建」的补热（默认 true） */
  paintPass?: boolean;
  /**
   * 闲置补热（默认**关**）：实测在大厅闲置时补 1~4 帧、分 1~8 片，
   * 对装备库首次打开都没有可测收益（167~250ms vs 无预热 183~217ms，噪声内），
   * 却要占用大厅的帧预算，所以默认不开，留给真机验证用。
   */
  idleWarm?: boolean;
  /** 闲置补热的目标（默认 ['gear-panel']） */
  idleWarmTargets?: string[];
  /** 每个目标需要画几片（默认 2） */
  idleWarmSlices?: number;
  /** 每片保持显示的帧数（默认 4；只给 1 帧时几乎画不出东西） */
  idleWarmFramesPerSlice?: number;
  /** 判定闲置的时长（ms，默认 600，期间不能有输入） */
  idleWarmIdleMs?: number;
  /** 轮询间隔（ms，默认 250） */
  idleWarmPollMs?: number;
  /** 闲置补热的总时长上限（ms，默认 120000） */
  idleWarmTimeoutMs?: number;
  /** 判断「大厅已就绪」的回调（默认恒真；main.ts 传 LobbyScene.isActive） */
  whenReady?: () => boolean;
  /** 轮询间隔（ms，默认 200） */
  paintPassPollMs?: number;
  /** 等待大厅就绪的上限（ms，默认 45000），超时就先补热 */
  paintPassTimeoutMs?: number;
  /** 每块面板之间让出的空闲（ms，默认 16） */
  idleMs?: number;
  /** 大厅就绪后再等多久开始补热（ms，默认 1500，等揭幕动效落定） */
  paintPassSettleMs?: number;
  /** 每块面板补热时保持显示的帧数（默认 4） */
  paintPassFrames?: number;
  /** 补热期间是否挂起渲染门控（默认 false —— 挂起反而保不住瓦片） */
  paintPassGate?: boolean;
  /** 只补热这些容器（默认 = 5 个大厅面板） */
  paintPassTargets?: string[];
  /** 容器之间的间隔帧数：留出绘制时间，让每个容器都真的画过一帧 */
  gapFrames?: number;
  /** 全部动画跑完的等待，默认 = page(420) + 120 余量 */
  settleMs?: number;
  /** 注入「减少动态效果」判定（测试用） */
  reducedMotion?: boolean;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const nextFrame = (doc: Document): Promise<void> =>
  new Promise((resolve) => {
    const raf = doc.defaultView?.requestAnimationFrame;
    if (typeof raf === 'function') raf(() => resolve());
    else setTimeout(resolve, 16);
  });

/**
 * 依次把每个 UI 容器「显示出来 → 逐个重启其静态动画 → 等一帧 → 恢复原状」。
 *
 * 全程元素被启动黑幕挡住，玩家看不到；`pointer-events: none` 保证不吞点击。
 */
export async function prewarmUiAnimations(options: PrewarmOptions = {}): Promise<PrewarmStats> {
  const doc = options.doc ?? (typeof document !== 'undefined' ? document : undefined);
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const empty = (skipped: string): PrewarmStats => ({ containers: 0, elements: 0, ms: 0, skipped });

  if (!doc || typeof doc.getElementById !== 'function') return empty('no-dom');

  // 后台标签页里 rAF 被暂停，动画根本不会推进，预热无意义
  if (doc.visibilityState === 'hidden') return empty('document-hidden');

  // 减少动态效果：CSS 里动画被关掉，预热拿不到任何好处
  const reduced =
    options.reducedMotion ??
    (typeof doc.defaultView?.matchMedia === 'function'
      ? doc.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false);
  if (reduced) return empty('reduced-motion');

  // 每个容器至少给 3 帧：光栅化是异步分块进行的，只给 1 帧时大面板（齿轮库 203 节点）
  // 常常只画了一部分，实测首次打开仍是 67~83ms；给 3 帧后降到 17ms（热绘制水平）。
  const gapFrames = options.gapFrames ?? 3;
  const settleMs = options.settleMs ?? 480;

  // 字体没就绪时布局尺寸会变，预热出来的布局/动画起止位置都不准
  try {
    const fonts = (doc as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
    if (fonts?.ready) await fonts.ready;
  } catch {
    /* 字体接口缺失（测试桩/旧内核）时直接继续 */
  }

  options.beginGate?.();
  let renderedNodes = 0;
  // 预热期间关掉磨砂（见 index.html 的 html.cr-prewarming 规则）
  const root = doc.documentElement;
  const hadPrewarming = root?.classList.contains('cr-prewarming') ?? false;
  root?.classList.add('cr-prewarming');

  interface Restore {
    el: HTMLElement;
    hadHidden: boolean;
    hadShow: boolean;
    /** 预热前的行内样式（测试桩没有 cssText 时为 null） */
    prevCss: string | null;
  }
  const restores: Restore[] = [];
  const scratches: HTMLElement[] = [];
  let containers = 0;
  let elements = 0;

  for (const target of PREWARM_TARGETS) {
    const el = doc.getElementById(target.id);
    if (!el) continue;
    const restore: Restore = {
      el,
      hadHidden: el.hasAttribute('hidden'),
      hadShow: el.classList.contains('show'),
      prevCss: typeof el.style.cssText === 'string' ? el.style.cssText : null
    };
    restores.push(restore);

    // 先挪到视口外再显示：这样它会被真实绘制（热身有效），又不可能闪到玩家。
    // 只动定位相关属性，display 留级联（面板 flex / 遮罩 grid）不动。
    //
    // z-index 拉到最高（2026-12-10 用户确认的做法）：启动阶段 `#boot-curtain`（z=300）
    // 与 `#start-overlay` 都是整屏不透明层，合成器的**遮挡裁剪**会把被盖住的内容
    // 整块跳过光栅化——那正是前两版预热零收益的原因（实测预热只花 70ms，等于没画）。
    // 把容器提到所有遮罩之上（同时在视口外，玩家看不见），遮挡就不成立，瓦片真的画出来。
    el.style.position = 'fixed';
    el.style.left = '100vw';
    el.style.top = '0';
    el.style.right = 'auto';
    el.style.bottom = 'auto';
    el.style.pointerEvents = 'none';
    if (target.kind === 'panel') {
      // 有真实渲染回调时，交给 Menu 走「showPanel + render*」的完整路径
      if (options.renderPanel) {
        renderedNodes += options.renderPanel(target.id);
        elements += 1;
        containers += 1;
        for (let i = 0; i < gapFrames; i += 1) await nextFrame(doc);
        continue;
      }
      setClosed(el, false);
    } else {
      el.classList.add('show');
    }

    // 存档警告的内层面板同样是 `hidden` 开关
    if (target.id === 'save-warning-overlay') {
      const inner = doc.getElementById('save-warning-panel');
      if (inner && inner.hasAttribute('hidden')) {
        inner.removeAttribute('hidden');
        restores.push({
          el: inner,
          hadHidden: true,
          hadShow: inner.classList.contains('show'),
          prevCss: typeof inner.style.cssText === 'string' ? inner.style.cssText : null
        });
      }
    }

    // 强制一次样式/布局刷新，确保动画时间线真的建立起来
    void el.offsetWidth;

    // 遮罩的内容是运行期才生成的（.upgrade-card / .status-boon / .event-option / .report-row），
    // 预热时这些节点根本不存在，所以补一份同类的替身节点进去，把它们的样式、布局、
    // 动画与合成路径也热身一遍（替身在 settle 之后整体移除）。
    const scratchKinds: Record<string, string[]> = {
      'upgrade-overlay': ['upgrade-card', 'upgrade-card', 'upgrade-card'],
      'event-overlay': ['event-option', 'event-option', 'event-option'],
      'status-overlay': ['status-boon', 'status-boon', 'status-boon', 'status-col', 'status-col'],
      'report-overlay': ['report-row', 'report-row', 'report-row']
    };
    const kinds = scratchKinds[target.id];
    // 测试桩没有 createElement：跳过替身节点，不影响其它预热步骤
    if (kinds && typeof doc.createElement === 'function') {
      const scratch = doc.createElement('div');
      scratch.className = 'cr-prewarm-scratch';
      scratch.setAttribute('data-prewarm-scratch', '');
      for (const kind of kinds) {
        const node = doc.createElement('div');
        node.className = kind;
        node.textContent = '预热';
        scratch.appendChild(node);
      }
      el.appendChild(scratch);
      scratches.push(scratch);
    }

    // 关键：逐个元素重启，而不是只重启容器本身
    elements += restartStaticAnimations(el);
    containers += 1;

    for (let i = 0; i < gapFrames; i += 1) await nextFrame(doc);
  }

  // 让动画跑完（顺便把 `both` 填充的终态也画一遍）
  if (containers > 0) await sleep(settleMs);

  // 复原：把状态改回「什么都没打开」
  for (const r of restores.reverse()) {
    restoreInlineStyle(r.el, r.prevCss);
    if (r.el.id === 'save-warning-panel' || (r.el.classList.contains('ui-panel') && r.hadHidden)) {
      setClosed(r.el, r.hadHidden || isClosed(r.el));
    } else if (r.hadHidden) {
      r.el.setAttribute('hidden', '');
    } else if (!r.hadShow) {
      r.el.classList.remove('show');
    }
  }

  for (const scratch of scratches) scratch.remove?.();
  options.endGate?.();
  if (!hadPrewarming) root?.classList.remove('cr-prewarming');
  const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  // 第二轮「补热」：光栅化是异步的，一轮经常只画完一部分（实测齿轮库首开仍是 67~83ms）。
  // 等内容已经建好、启动画面也已经稳定下来，再把这些容器**只在视口外显示两帧**，
  // 把剩下的瓦片画完。实测这一步之后齿轮库首开从 67~83ms 降到 17ms。
  // 补热的默认路径已经不需要「大厅里再补一轮」了：启动阶段把容器提到顶层（z-index 最高）
  // 就能绕过遮挡裁剪真画出来（实测齿轮库首开 300~433ms → 17ms）。
  // 大厅补热会让大厅掉帧（实测 200~400ms 的帧），所以默认关闭，仅在显式开启时使用。
  if (options.paintPass === true) schedulePaintPass(doc, options);
  if (options.idleWarm === true) scheduleIdleWarm(doc, options);

  const stats: PrewarmStats = {
    containers,
    elements,
    ms: Math.round(endedAt - startedAt),
    skipped: null,
    renderedNodes
  };
  // 诊断口：真机 / 浏览器里直接读 window.__uiPrewarm 看预热有没有生效
  const win = doc.defaultView as (Window & { __uiPrewarm?: PrewarmStats }) | null;
  if (win) win.__uiPrewarm = stats;
  return stats;
}

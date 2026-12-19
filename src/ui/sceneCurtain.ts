/**
 * 场景过渡幕布（DOM）。
 *
 * 用户 2026-11-29「点继续后回到大厅的过渡太突兀」：原先只有相机 fadeOut，
 * 而结算单的遮罩在它之前就淡掉了——中间会闪回一帧明亮的战场（HUD 还在），
 * 然后大厅从黑里硬切出来。这层幕布把整段接起来：
 *
 *   点「继续」→ 幕布落下（世界与 HUD 一起黑，结算单仍在幕布之上）
 *   → 全黑后切场景并摘掉结算单（切换过程完全不可见）
 *   → LobbyScene 的相机 fadeIn 与幕布抬起同时进行（同一颜色，读作一次连续淡入）
 *
 * 颜色必须与 `SCENE_TRANSITION.color` 一致（#071522），见 index.html 的
 * `#scene-curtain` 注释。
 */

const EL_ID = 'scene-curtain';

/** 幕布落下 / 抬起的默认时长（ms）。与 CSS transition 的 360ms 对齐。 */
export const SCENE_CURTAIN_MS = 360;

function el(): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.getElementById(EL_ID);
}

/** 幕布落下（画面变黑）。返回在过渡结束后 resolve 的 Promise（元素缺失时立刻 resolve）。 */
export function curtainDown(ms = SCENE_CURTAIN_MS): Promise<void> {
  const node = el();
  if (!node) return Promise.resolve();
  node.classList.remove('instant');
  node.style.transitionDuration = `${ms}ms`;
  // 强制回流：上一轮若刚抬起到一半，直接加 on 不会重新触发过渡
  void node.offsetWidth;
  node.classList.add('on');
  return new Promise((resolve) => setTimeout(resolve, ms + 20));
}

/** 幕布抬起（露出新场景）。 */
export function curtainUp(ms = 520): Promise<void> {
  const node = el();
  if (!node) return Promise.resolve();
  node.style.transitionDuration = `${ms}ms`;
  node.classList.add('on');
  void node.offsetWidth;
  node.classList.remove('on');
  return new Promise((resolve) => setTimeout(resolve, ms + 20));
}

/** 立即清空幕布（不做过渡）：场景异常重启/开发热更时的兜底。 */
export function curtainReset(): void {
  const node = el();
  if (!node) return;
  node.classList.add('instant');
  node.classList.remove('on');
  void node.offsetWidth;
  node.classList.remove('instant');
}

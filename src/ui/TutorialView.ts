import './hud.css';

/**
 * 教程提示条：**一行横幅，常驻可读**。
 *
 * 用户两次反馈后的结论：
 * 1. 「教程不要默认收起」——不能要求玩家先发现并点开「+」；
 * 2. 「教程直接用回之前的样式，不要现在这种展开式」。
 *
 * 所以这里不做 `<details>` 展开/收起，标题、步骤号与说明始终在同一行内可见，
 * 说明文字超宽时换行而不是变成可折叠区域。
 */
export class TutorialView {
  public readonly element: HTMLElement;
  private readonly title: HTMLElement;
  private readonly count: HTMLElement;
  private readonly description: HTMLElement;

  public constructor(onSkip: () => void, doc: Document = document) {
    this.element = doc.createElement('aside');
    this.element.className = 'cr-tutorial';
    this.element.setAttribute('aria-label', '操作教程');
    // 只放一个「跳过教程」可点区域；说明文字本身不接收点击。
    this.element.innerHTML = `
      <div class="cr-tutorial-bar">
        <span class="cr-tutorial-label">教程</span>
        <span data-tutorial-count></span>
        <b data-tutorial-title></b>
        <span data-tutorial-description></span>
        <button type="button" data-tutorial-skip>跳过</button>
      </div>`;
    this.count = this.element.querySelector('[data-tutorial-count]')!;
    this.title = this.element.querySelector('[data-tutorial-title]')!;
    this.description = this.element.querySelector('[data-tutorial-description]')!;
    this.element.querySelector('[data-tutorial-skip]')!.addEventListener('click', onSkip);
    // DOM 按钮不应变成 Phaser 的世界按下 / 持续攻击输入。
    for (const type of ['pointerdown', 'touchstart', 'keydown']) {
      this.element.addEventListener(type, e => e.stopPropagation());
    }
    // End/cancel 必须仍能到达 Phaser 的全局释放处理：
    // 手势在画布上开始、在这条横幅上结束时，若吞掉 pointerup 会卡住 attackHeld。
    doc.body.append(this.element);
  }

  public update(title: string, description: string, count: string): void {
    this.title.textContent = title;
    this.count.textContent = count;
    this.description.textContent = description;
  }

  public destroy(): void { this.element.remove(); }
}

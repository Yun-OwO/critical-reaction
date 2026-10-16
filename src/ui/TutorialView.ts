import './hud.css';

/** Compact summary, readable optional detail; no blank full-width canvas banner. */
export class TutorialView {
  public readonly element: HTMLElement;
  private readonly title: HTMLElement;
  private readonly count: HTMLElement;
  private readonly description: HTMLElement;
  private readonly details: HTMLDetailsElement;

  public constructor(onSkip: () => void, doc: Document = document) {
    this.element = doc.createElement('aside');
    this.element.className = 'cr-tutorial';
    this.element.setAttribute('aria-label', '操作教程');
    this.element.innerHTML = `<details><summary><span data-tutorial-title><span class="cr-tutorial-short">教程</span><span class="cr-tutorial-long"></span></span><span data-tutorial-count></span></summary><div class="cr-tutorial-content"><p data-tutorial-description></p><footer><button type="button" data-tutorial-collapse>收起提示</button><button type="button" data-tutorial-skip>跳过教程</button></footer></div></details>`;
    this.title = this.element.querySelector('.cr-tutorial-long')!;
    this.count = this.element.querySelector('[data-tutorial-count]')!;
    this.description = this.element.querySelector('[data-tutorial-description]')!;
    this.details = this.element.querySelector('details')!;
    this.element.querySelector('[data-tutorial-collapse]')!.addEventListener('click', () => { this.details.open = false; });
    this.element.querySelector('[data-tutorial-skip]')!.addEventListener('click', onSkip);
    this.element.addEventListener('keydown', e => {
      if (e.key === 'Escape') { this.details.open = false; this.element.querySelector('summary')?.focus(); }
    });
    // DOM buttons don't become Phaser pointer presses / held attacks.
    for (const type of ['pointerdown', 'touchstart', 'keydown']) {
      this.element.addEventListener(type, e => e.stopPropagation());
    }
    // End/cancel must still reach Phaser's global release handlers if a gesture
    // began on the canvas and ends over this panel. Blocking pointerup sticks attackHeld.
    doc.body.append(this.element);
  }

  public update(title: string, description: string, count: string): void {
    this.title.textContent = ` · ${title}`;
    this.count.textContent = count;
    this.description.textContent = description;
    this.details.open = false;
  }

  public destroy(): void { this.element.remove(); }
}

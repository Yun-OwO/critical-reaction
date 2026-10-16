/** Selection preview only. GameScene remains the sole owner of applying a boon. */
export class BoonPager {
  private index = 0;
  private readonly nav: HTMLElement;
  private readonly confirm: HTMLButtonElement;

  public constructor(private readonly cards: readonly HTMLElement[], onConfirm: (index: number) => void, doc: Document = document) {
    this.nav = doc.createElement('nav');
    this.nav.id = 'boon-navigation';
    this.nav.setAttribute('aria-label', '切换祝福预览');
    cards.forEach((card, index) => {
      const button = doc.createElement('button');
      button.type = 'button';
      button.textContent = `${index + 1}`;
      button.setAttribute('aria-label', `查看第${index + 1}项祝福`);
      button.addEventListener('click', () => this.select(index));
      this.nav.append(button);
    });
    const counter = doc.createElement('span');
    counter.dataset.boonCounter = '';
    this.nav.append(counter);
    doc.getElementById('upgrade-cards')!.before(this.nav);
    this.confirm = doc.createElement('button');
    this.confirm.id = 'boon-confirm'; this.confirm.type = 'button';
    this.confirm.addEventListener('click', () => onConfirm(this.index));
    doc.getElementById('upgrade-skip')!.before(this.confirm);
    this.select(0);
  }

  public select(index: number): void {
    this.index = Math.max(0, Math.min(this.cards.length - 1, index));
    this.cards.forEach((card, i) => {
      card.dataset.active = String(i === this.index);
      const nav = this.nav.querySelectorAll('button')[i];
      nav.setAttribute('aria-pressed', String(i === this.index));
    });
    this.nav.querySelector('[data-boon-counter]')!.textContent = `${this.index + 1}/${this.cards.length}`;
    this.confirm.textContent = `选择：${this.cards[this.index]?.querySelector('.card-name')?.textContent ?? ''}`;
  }

  public destroy(): void { this.nav.remove(); this.confirm.remove(); }
}

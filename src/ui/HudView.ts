import { iconSvg } from '../game/visual/iconPaths';
import type { HudSnapshot } from './hudSnapshot';
import './hud.css';

/** Scene-owned DOM HUD. CSS pixels are independent of the world's FIT scale / DPR. */
export class HudView {
  public readonly element: HTMLElement;
  private readonly fields = new Map<string, HTMLElement>();

  public constructor(doc: Document = document) {
    this.element = doc.createElement('div');
    this.element.className = 'cr-hud';
    this.element.innerHTML = `
      <section class="cr-hud-vitals cr-hud-surface" aria-label="生命和电子">
        <div class="cr-hud-health-row">${iconSvg('core', 20)}<strong data-hud="health"></strong><span data-hud="shield"></span></div>
        <div class="cr-hud-meter" aria-hidden="true"><i data-hud="health-fill"></i></div>
        <div class="cr-hud-energy"><span data-hud="valence"></span><b data-hud="electrons"></b></div>
      </section>
      <section class="cr-hud-temperature cr-hud-surface" aria-label="温度和临界时间">
        <div><strong data-hud="temperature"></strong><b data-hud="temperatureState"></b></div>
        <div class="cr-hud-meter" aria-hidden="true"><i data-hud="temperature-fill"></i></div>
        <span data-hud="dash"></span>
      </section>
      <section class="cr-hud-route cr-hud-surface" aria-label="路线和负载">
        <span class="cr-hud-weapon"><span data-hud="weapon"></span><b data-hud="mode"></b></span>
        <span data-hud="route"></span><span data-hud="samples"></span><span data-hud="load"></span>
      </section>`;
    this.element.querySelectorAll<HTMLElement>('[data-hud]').forEach(el => this.fields.set(el.dataset.hud!, el));
    doc.body.append(this.element);
  }

  public update(snapshot: HudSnapshot): void {
    for (const [key, value] of Object.entries(snapshot)) {
      const el = this.fields.get(key);
      if (el && el.textContent !== String(value)) el.textContent = String(value);
    }
    const health = this.fields.get('health-fill')!;
    const temperature = this.fields.get('temperature-fill')!;
    const healthScale = `scaleX(${snapshot.healthRatio})`;
    const heatScale = `scaleX(${snapshot.temperatureRatio})`;
    if (health.style.transform !== healthScale) health.style.transform = healthScale;
    if (temperature.style.transform !== heatScale) temperature.style.transform = heatScale;
    if (this.element.dataset.heat !== snapshot.heat) this.element.dataset.heat = snapshot.heat;
    if (this.element.dataset.health !== snapshot.healthBand) this.element.dataset.health = snapshot.healthBand;
    const mode = snapshot.mode === '氧化' ? 'oxidized' : 'reduced';
    if (this.element.dataset.mode !== mode) this.element.dataset.mode = mode;
  }

  /** Use canvas display bounds, not window size: FIT letterboxing is not HUD space. */
  public layout(rect: Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>, controls?: { left: number; right: number }): void {
    Object.assign(this.element.style, { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    this.element.dataset.narrow = String(rect.width < 600);
    const route = this.element.querySelector<HTMLElement>('.cr-hud-route')!;
    if (controls && rect.width > rect.height) {
      route.style.left = `${(controls.left + controls.right) / 2}px`;
      route.style.maxWidth = `${Math.max(100, controls.right - controls.left)}px`;
    } else { route.style.left = ''; route.style.maxWidth = ''; }
  }

  public destroy(): void { this.element.remove(); this.fields.clear(); }
}

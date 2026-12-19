import { describe, expect, it, beforeEach } from 'vitest';
import { classifyUiTarget, lastUiSfx, resetUiSfxState, setUiSoundSink, uiSfx } from '../src/ui/uiSound';
import { SFX_VOLUME_TIERS } from '../src/game/audio/SfxCues';

/**
 * node 环境的 DOM 桩不支持 innerHTML 解析（见 tests/setup/dom-stub.ts），
 * 所以这里直接构造满足 classifyUiTarget 所需最小契约的假元素。
 * 断言的是「分类规则」本身，不涉及真实浏览器布局。
 */
function fakeEl(options: {
  tag?: string;
  classes?: string[];
  attrs?: Record<string, string>;
  dataset?: Record<string, string>;
} = {}): HTMLElement {
  const classes = new Set(options.classes ?? []);
  return {
    tagName: (options.tag ?? 'div').toUpperCase(),
    dataset: options.dataset ?? {},
    classList: { contains: (name: string) => classes.has(name) },
    hasAttribute: (name: string) => Object.hasOwn(options.attrs ?? {}, name),
    matches: () => false
  } as unknown as HTMLElement;
}

describe('UI 音效兜底层（m04687）', () => {
  beforeEach(() => resetUiSfxState());

  it('按元素语义给出默认音色：普通按钮=click，tab/setting-row=toggle', () => {
    // 分类只给 cue id，音量由 SfxCues 配置决定（调用层不再写数字）
    expect(classifyUiTarget(fakeEl({ tag: 'button' }))).toEqual({ cue: 'click' });
    expect(classifyUiTarget(fakeEl({ tag: 'button', attrs: { 'data-tab': '画面' } }))).toEqual({ cue: 'toggle' });
    expect(classifyUiTarget(fakeEl({ classes: ['setting-row'] }))).toEqual({ cue: 'toggle' });
    expect(classifyUiTarget(fakeEl({ tag: 'button', classes: ['ui-button'] }))).toEqual({ cue: 'click' });
  });

  it('data-sfx 可以覆盖默认键（升级/确认这类语义交给业务决定）', () => {
    expect(classifyUiTarget(fakeEl({ tag: 'button', dataset: { sfx: 'upgrade' } }))?.cue).toBe('upgrade');
  });

  it('纯展示元素不发声', () => {
    expect(classifyUiTarget(fakeEl({ classes: ['relic-effect'] }))).toBeNull();
  });

  it('45ms 去重窗口：同一次点击里显式 uiSfx 与委托层不会各响一次', () => {
    const played: string[] = [];
    setUiSoundSink({ play: (o) => played.push(o.event) });
    uiSfx('upgrade');
    uiSfx('click'); // 被去重
    expect(played).toEqual(['upgrade']);
    expect(lastUiSfx().key).toBe('upgrade');
  });

  it('sink 未注入时静默不报错；委托点击用 quiet 档', () => {
    uiSfx('click'); // 不该抛
    const played: number[] = [];
    setUiSoundSink({ play: (o) => played.push(o.volume) });
    uiSfx('click');
    expect(played).toEqual([SFX_VOLUME_TIERS.quiet]);
  });
});

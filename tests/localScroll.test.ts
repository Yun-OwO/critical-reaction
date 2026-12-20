import { describe, expect, it } from 'vitest';
import { readIndexHtml, readUiCss } from './helpers/uiSource';

// Check the last rule, not a declaration left behind by a previous layout.
const css = readUiCss().replace(/\/\*[\s\S]*?\*\//g, '');
const html = readIndexHtml();
const local = css.match(/#ui-root :is\(#settings-content,[^{}]*\{([^{}]+)\}/);

describe('固定操作区与局部滚动', () => {
  it('外框不再随内容滚动，面板标题和返回键留在视口内', () => {
    expect(css).toMatch(/#ui-root > \.ui-panel > \.ui-panel-scroll\s*\{[^}]*overflow:\s*hidden/);
    expect(html.match(/<div class="ui-panel-scroll">/g)).toHaveLength(5);
  });

  it('只有可变长度内容接收纵向滚动，触底不将滚动传到背景', () => {
    expect(local?.[1]).toMatch(/overflow-y:\s*auto/);
    expect(local?.[1]).toMatch(/overscroll-behavior:\s*contain/);
    for (const selector of ['.gear-grid', '.relic-grid', '.wp-section', '.dye-mix', '#event-options', '#upgrade-cards', '#status-panel-body']) {
      expect(local?.[0]).toContain(selector);
    }
    expect(css).toMatch(/#gear-panel \.gear-grid, #relic-panel \.relic-grid\s*\{[^}]*grid-auto-rows:\s*max-content/);
  });

  it('武器取两栏共用摘要，内容行可收缩', () => {
    expect(css).toMatch(/#weapon-panel #weapon-list-content\s*\{[^}]*grid-template:\s*auto minmax\(0, 1fr\) \/ repeat\(2, minmax\(0, 1fr\)\)/);
    expect(css).toMatch(/#weapon-panel \.wp-section\s*\{[^}]*max-height:\s*100%/);
  });

  it('读档异常详情可滚，恢复按钮在滚动区域外', () => {
    expect(html).toMatch(/<div class="save-message">[^]*?id="save-warning-error"[^]*?<\/div>\s*<div class="ui-actions">/);
    expect(local?.[0]).toContain('#save-warning-panel .save-message');
  });
});

import MarkdownIt from 'markdown-it';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  normalizeMarkdownPreviewKitConfig,
  type GithubMarkdownSettings,
} from '../src/config';
import { applyGithubMarkdownPlugin } from '../src/github/markdownPlugin';

function createGithubMd(getSettings: () => GithubMarkdownSettings) {
  const md = new MarkdownIt({ html: false, linkify: true });
  applyGithubMarkdownPlugin(md, { getSettings });
  return md;
}

describe('github/markdownPlugin', () => {
  it('renders all 5 GitHub alerts with inline accessible SVGs and nested content', () => {
    const md = createGithubMd(() => DEFAULT_CONFIG.github);

    const src = [
      '> [!NOTE]',
      '> Useful information with **bold** and:',
      '> - nested list item',
      '',
      '> [!TIP]',
      '> Helpful advice.',
      '',
      '> [!IMPORTANT]',
      '> Key prerequisite.',
      '',
      '> [!WARNING]',
      '> Urgent caution.',
      '',
      '> [!CAUTION]',
      '> Destructive action.',
      '',
      '> Regular blockquote should remain untouched.',
    ].join('\n');

    const html = md.render(src);

    for (const kind of ['note', 'tip', 'important', 'warning', 'caution']) {
      expect(html).toContain(`class="markdown-alert markdown-alert-${kind}"`);
    }

    const icons = [...html.matchAll(/<svg\b[^>]*class="markdown-alert-icon"[^>]*>/g)];
    expect(icons).toHaveLength(5);
    for (const [tag] of icons) {
      expect(tag).toContain('aria-hidden="true"');
    }

    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<li>nested list item</li>');
    expect(html).toContain('<blockquote>\n<p>Regular blockquote should remain untouched.</p>\n</blockquote>');
  });

  it('renders GitHub task lists cleanly for unordered and ordered lists', () => {
    const md = createGithubMd(() => DEFAULT_CONFIG.github);

    const src = [
      '- [ ] Open item',
      '- [x] Completed item',
      '  - [X] Nested checked item',
      '',
      '1. [ ] Ordered open',
      '2. [x] Ordered done',
    ].join('\n');

    const html = md.render(src);

    expect(html).toContain('<ul class="task-list-container">');
    expect(html).toContain('<ol class="task-list-container">');
    expect(html).toContain('class="task-list-item-label"');
    const checkboxes = [...html.matchAll(/<input\b[^>]*class="task-list-item-checkbox"[^>]*>/g)];
    expect(checkboxes).toHaveLength(5);
    const checkedBoxes = checkboxes.filter(([tag]) => /\bchecked\b/.test(tag));
    expect(checkedBoxes).toHaveLength(3);
    for (const [tag] of checkboxes) {
      expect(tag).toContain('disabled="disabled"');
    }
  });

  it('renders footnotes and emoji shortcodes without rewriting ASCII emoticons or URLs', () => {
    const md = createGithubMd(() => DEFAULT_CONFIG.github);

    const src = [
      'Shipping offline features :rocket: :+1: while keeping :) and https://example.com/a:b intact[^1].',
      '',
      '[^1]: Offline extension bundle note.',
    ].join('\n');

    const html = md.render(src);

    expect(html).toContain('🚀');
    expect(html).toContain('👍');
    expect(html).toContain(':) and');
    expect(html).toContain('https://example.com/a:b');
    expect(html).toContain('class="footnote-ref"');
    expect(html).toContain('<section class="footnotes">');
    expect(html).toContain('Offline extension bundle note.');
    expect(html).toContain('class="footnote-backref"');
  });

  it('toggles every GitHub feature at render time on cached tokens', () => {
    const settings: GithubMarkdownSettings = { ...DEFAULT_CONFIG.github };
    const md = createGithubMd(() => settings);

    const src = [
      '> [!NOTE]',
      '> Alert **body** text.',
      '',
      '- [ ] Todo task',
      '- [x] Done task',
      '',
      'Launch :rocket: item[^1].',
      '',
      '[^1]: Footnote body.',
    ].join('\n');

    // Simulate VS Code caching parsed tokens once and only calling md.renderer.render on refresh
    const cachedTokens = md.parse(src, {});

    const allOn = md.renderer.render(cachedTokens, md.options, {});
    expect(allOn).toContain('class="markdown-alert markdown-alert-note"');
    expect(allOn).toContain('class="task-list-item-checkbox"');
    expect(allOn).toContain('class="footnote-ref"');
    expect(allOn).toContain('<section class="footnotes">');
    expect(allOn).toContain('🚀');

    settings.alerts = false;
    const alertsOff = md.renderer.render(cachedTokens, md.options, {});
    expect(alertsOff).not.toContain('markdown-alert');
    expect(alertsOff).toContain('<blockquote>');
    expect(alertsOff).toContain('<strong>body</strong>');
    settings.alerts = true;

    settings.taskLists = false;
    const tasksOff = md.renderer.render(cachedTokens, md.options, {});
    expect(tasksOff).not.toContain('task-list-container');
    expect(tasksOff).not.toContain('<input');
    expect(tasksOff).toContain('[ ] Todo task');
    expect(tasksOff).toContain('[x] Done task');
    settings.taskLists = true;

    settings.footnotes = false;
    const footnotesOff = md.renderer.render(cachedTokens, md.options, {});
    expect(footnotesOff).not.toContain('class="footnote-ref"');
    expect(footnotesOff).not.toContain('<section class="footnotes">');
    expect(footnotesOff).toContain('[^1]');
    settings.footnotes = true;

    settings.emoji = false;
    const emojiOff = md.renderer.render(cachedTokens, md.options, {});
    expect(emojiOff).not.toContain('🚀');
    expect(emojiOff).toContain(':rocket:');
  });

  it('normalizes markdownPreviewKit configuration safely with fallback defaults', () => {
    const cfg = normalizeMarkdownPreviewKitConfig({
      plantuml: {
        enabled: false,
        fenceLanguages: [' UML ', 'puml', 'uml', ''],
        maxSvgSize: 4096,
        defaultTheme: ' cerulean ',
        includeMaxDepth: 99,
      },
      github: {
        alerts: false,
        taskLists: 'yes' as unknown as boolean,
        footnotes: false,
        emoji: true,
      },
    });

    expect(cfg.plantuml).toEqual({
      enabled: false,
      fenceLanguages: ['uml', 'puml'],
      maxSvgSize: 4096,
      defaultTheme: 'cerulean',
      autoDarkMode: true,
      enableLocalIncludes: true,
      includeMaxDepth: 20,
    });
    expect(cfg.github).toEqual({
      alerts: false,
      taskLists: true,
      footnotes: false,
      emoji: true,
    });
  });
});

import { alert } from '@mdit/plugin-alert';
import { footnote } from '@mdit/plugin-footnote';
import { tasklist } from '@mdit/plugin-tasklist';
import type { MarkdownIt, Renderer, Token } from 'markdown-it';
import { full as emojiFull } from 'markdown-it-emoji';
import type * as vscode from 'vscode';
import type { GithubMarkdownSettings } from '../config';

export interface GithubPluginDeps {
  getSettings: (docUri?: vscode.Uri) => GithubMarkdownSettings;
}

const ALERT_TYPES = ['note', 'tip', 'important', 'warning', 'caution'] as const;
type AlertType = (typeof ALERT_TYPES)[number];

const ALERT_LABELS: Record<AlertType, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
};

const ALERT_OCTICON_PATHS: Record<AlertType, string> = {
  note: 'M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z',
  tip: 'M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z',
  important:
    'M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  warning:
    'M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  caution:
    'M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z',
};

function isAlertType(value: string): value is AlertType {
  return Object.prototype.hasOwnProperty.call(ALERT_LABELS, value);
}

function renderOcticonSvg(type: AlertType): string {
  const pathData = ALERT_OCTICON_PATHS[type];
  return (
    `<svg class="markdown-alert-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">` +
    `<path fill="currentColor" d="${pathData}"></path></svg>`
  );
}

function getDocUri(env: unknown): vscode.Uri | undefined {
  if (!env || typeof env !== 'object') {
    return undefined;
  }
  const candidate = (env as { currentDocument?: unknown }).currentDocument;
  if (
    candidate &&
    typeof candidate === 'object' &&
    typeof (candidate as { scheme?: unknown }).scheme === 'string'
  ) {
    return candidate as vscode.Uri;
  }
  return undefined;
}

export type RenderRule = NonNullable<MarkdownIt['renderer']['rules'][string]>;
type RenderEnv = Parameters<RenderRule>[3];

function getTokenClassList(token: Token): string[] {
  const rawClass = token.attrGet('class');
  if (rawClass === null || rawClass === undefined) {
    return [];
  }
  return String(rawClass)
    .split(/\s+/)
    .filter((c) => c.length > 0);
}

function stripClassFromTokenAttrs(token: Token, ...classesToRemove: string[]): Token {
  const classes = getTokenClassList(token);
  const removeSet = new Set(classesToRemove);
  if (!classes.some((c) => removeSet.has(c))) {
    return token;
  }
  const nextClasses = classes.filter((c) => !removeSet.has(c)).join(' ');
  const cloned = Object.create(Object.getPrototypeOf(token)) as Token;
  Object.assign(cloned, token);
  const nextAttrs: NonNullable<Token['attrs']> = [];
  for (const entry of token.attrs ?? []) {
    if (entry[0] !== 'class') {
      nextAttrs.push(entry);
    } else if (nextClasses.length > 0) {
      nextAttrs.push(['class', nextClasses]);
    }
  }
  cloned.attrs = nextAttrs;
  return cloned;
}

function filterFootnoteTailTokens(tokens: Token[]): Token[] {
  const filtered: Token[] = [];
  let skipping = false;
  for (const token of tokens) {
    if (token.type === 'footnote_block_open') {
      skipping = true;
      continue;
    }
    if (token.type === 'footnote_block_close') {
      skipping = false;
      continue;
    }
    if (!skipping) {
      filtered.push(token);
    }
  }
  return filtered;
}

function renderFallbackToken(
  defaultRule: RenderRule | undefined,
  tokens: Token[],
  idx: number,
  options: MarkdownIt['options'],
  env: RenderEnv,
  self: Renderer,
): string {
  if (defaultRule) {
    return defaultRule(tokens, idx, options, env, self);
  }
  return self.renderToken(tokens, idx, options);
}

/**
 * Registers GitHub Markdown extras (Alerts, Task Lists, Footnotes, Emoji shortcodes)
 * with render-time settings gating so VS Code settings toggles apply live even when
 * markdown-it's parse token cache is warm.
 */
export function applyGithubMarkdownPlugin(md: MarkdownIt, deps: GithubPluginDeps): MarkdownIt {
  let activeSettings: GithubMarkdownSettings | undefined;
  let tasklistLabelDepth = 0;

  const currentSettings = (env: unknown): GithubMarkdownSettings =>
    activeSettings ?? deps.getSettings(getDocUri(env));

  md.use(alert, {
    alertNames: [...ALERT_TYPES],
    deep: true,
    openRenderer: (tokens, idx, _options, env, self) => {
      const token = tokens[idx];
      if (!token) {
        return '';
      }
      if (!currentSettings(env).alerts) {
        const cleaned = stripClassFromTokenAttrs(
          token,
          'markdown-alert',
          ...ALERT_TYPES.map((t) => `markdown-alert-${t}`),
        );
        return `<blockquote${self.renderAttrs(cleaned)}>\n`;
      }
      return `<div${self.renderAttrs(token)}>\n`;
    },
    titleRenderer: (tokens, idx, _options, env, self) => {
      const token = tokens[idx];
      if (!token) {
        return '';
      }
      if (!currentSettings(env).alerts) {
        const cleaned = stripClassFromTokenAttrs(token, 'markdown-alert-title');
        return `<p${self.renderAttrs(cleaned)}>[!${md.utils.escapeHtml(token.content)}]</p>\n`;
      }
      const kind = token.markup.toLowerCase();
      if (!isAlertType(kind)) {
        return `<p${self.renderAttrs(token)}>${md.utils.escapeHtml(token.content)}</p>\n`;
      }
      return `<p${self.renderAttrs(token)}>${renderOcticonSvg(kind)}<span>${ALERT_LABELS[kind]}</span></p>\n`;
    },
    closeRenderer: (_tokens, _idx, _options, env) => {
      if (!currentSettings(env).alerts) {
        return `</blockquote>\n`;
      }
      return `</div>\n`;
    },
  });

  md.use(tasklist, {
    disabled: true,
    label: true,
  });

  md.use(footnote);
  md.use(emojiFull, { shortcuts: {} });

  const defaultCheckboxRule = md.renderer.rules.checkbox_input;
  const defaultLabelOpenRule = md.renderer.rules.label_open;
  const defaultLabelCloseRule = md.renderer.rules.label_close;
  const defaultBulletListOpenRule = md.renderer.rules.bullet_list_open;
  const defaultOrderedListOpenRule = md.renderer.rules.ordered_list_open;
  const defaultListItemOpenRule = md.renderer.rules.list_item_open;
  const defaultFootnoteRefRule = md.renderer.rules.footnote_ref;
  const defaultEmojiRule = md.renderer.rules.emoji;

  md.renderer.rules.checkbox_input = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    if (!token) {
      return '';
    }
    if (!currentSettings(env).taskLists) {
      return token.attrGet('checked') !== null ? '[x] ' : '[ ] ';
    }
    return renderFallbackToken(defaultCheckboxRule, tokens, idx, options, env, self);
  };

  md.renderer.rules.label_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    if (!token) {
      return '';
    }
    if (
      !currentSettings(env).taskLists &&
      getTokenClassList(token).includes('task-list-item-label')
    ) {
      tasklistLabelDepth += 1;
      return '';
    }
    return renderFallbackToken(defaultLabelOpenRule, tokens, idx, options, env, self);
  };

  md.renderer.rules.label_close = (tokens, idx, options, env, self) => {
    if (!currentSettings(env).taskLists && tasklistLabelDepth > 0) {
      tasklistLabelDepth -= 1;
      return '';
    }
    return renderFallbackToken(defaultLabelCloseRule, tokens, idx, options, env, self);
  };

  const wrapTasklistClassRule = (
    defaultRule: RenderRule | undefined,
    classToStrip: string,
  ): RenderRule => {
    return (tokens, idx, options, env, self) => {
      const token = tokens[idx];
      if (!token || currentSettings(env).taskLists) {
        return renderFallbackToken(defaultRule, tokens, idx, options, env, self);
      }
      const patched = stripClassFromTokenAttrs(token, classToStrip);
      if (patched === token) {
        return renderFallbackToken(defaultRule, tokens, idx, options, env, self);
      }
      const nextTokens = tokens.slice();
      nextTokens[idx] = patched;
      return renderFallbackToken(defaultRule, nextTokens, idx, options, env, self);
    };
  };

  md.renderer.rules.bullet_list_open = wrapTasklistClassRule(
    defaultBulletListOpenRule,
    'task-list-container',
  );
  md.renderer.rules.ordered_list_open = wrapTasklistClassRule(
    defaultOrderedListOpenRule,
    'task-list-container',
  );
  md.renderer.rules.list_item_open = wrapTasklistClassRule(
    defaultListItemOpenRule,
    'task-list-item',
  );

  md.renderer.rules.footnote_ref = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    if (!token) {
      return '';
    }
    if (!currentSettings(env).footnotes) {
      const meta = token.meta as { label?: string; id?: number } | undefined;
      const label = meta?.label ?? String((meta?.id ?? 0) + 1);
      return `[^${md.utils.escapeHtml(label)}]`;
    }
    return renderFallbackToken(defaultFootnoteRefRule, tokens, idx, options, env, self);
  };

  md.renderer.rules.emoji = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    if (!token) {
      return '';
    }
    if (!currentSettings(env).emoji) {
      return md.utils.escapeHtml(`:${token.markup}:`);
    }
    return renderFallbackToken(defaultEmojiRule, tokens, idx, options, env, self);
  };

  const originalRender = md.renderer.render;
  md.renderer.render = function renderWithGithubConfig(tokens, options, env) {
    const prevSettings = activeSettings;
    const prevDepth = tasklistLabelDepth;
    activeSettings = deps.getSettings(getDocUri(env));
    tasklistLabelDepth = 0;

    try {
      const effectiveTokens = activeSettings.footnotes
        ? tokens
        : filterFootnoteTailTokens(tokens);
      return originalRender.call(this, effectiveTokens, options, env);
    } finally {
      activeSettings = prevSettings;
      tasklistLabelDepth = prevDepth;
    }
  };

  return md;
}

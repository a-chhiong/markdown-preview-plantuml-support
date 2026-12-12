export type ThemeMode = 'light' | 'dark';

export interface PreviewConfigPayload {
  maxSvgSize: number;
  defaultTheme: string;
  autoDarkMode: boolean;
}

export interface EffectiveRenderPlan {
  lines: string[];
  dark: boolean;
  maxSvgSize: number;
}

const EXPLICIT_THEME_RE = /^\s*!theme\s+\S+/im;
const BLOCK_COMMENT_RE = /\/'[\s\S]*?'\//g;
const LINE_COMMENT_RE = /^\s*'.*$/gm;
const START_DIRECTIVE_RE = /^\s*@start\w*/i;

/**
 * Detects whether the VS Code preview theme is dark, explicitly excluding
 * `vscode-high-contrast-light` (where `vscode-high-contrast` is also set).
 */
export function getThemeMode(body: HTMLElement = document.body): ThemeMode {
  const { classList } = body;
  if (classList.contains('vscode-dark')) {
    return 'dark';
  }
  if (
    classList.contains('vscode-high-contrast') &&
    !classList.contains('vscode-high-contrast-light')
  ) {
    return 'dark';
  }
  return 'light';
}

/**
 * Observes VS Code theme class changes on `document.body` and triggers callback only when
 * light/dark mode flips. Returns a cleanup function.
 */
export function observeThemeChanges(
  onThemeFlip: (nextMode: ThemeMode) => void,
  body: HTMLElement = document.body,
): () => void {
  let currentMode = getThemeMode(body);
  const ObserverCtor = body.ownerDocument.defaultView?.MutationObserver ?? MutationObserver;

  const observer = new ObserverCtor(() => {
    const nextMode = getThemeMode(body);
    if (nextMode !== currentMode) {
      currentMode = nextMode;
      onThemeFlip(nextMode);
    }
  });

  observer.observe(body, {
    attributes: true,
    attributeFilter: ['class'],
  });

  return () => observer.disconnect();
}

function stripPlantUmlComments(source: string): string {
  return source.replace(BLOCK_COMMENT_RE, '').replace(LINE_COMMENT_RE, '');
}

export function hasExplicitThemeDirective(source: string): boolean {
  return EXPLICIT_THEME_RE.test(stripPlantUmlComments(source));
}

function countBraces(line: string): number {
  let delta = 0;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '{') {
      delta += 1;
    } else if (line[i] === '}') {
      delta -= 1;
    }
  }
  return delta;
}

function isPaletteEntry(key: string, value: string): boolean {
  const normalizedKey = key.trim().toLowerCase();
  const normalizedValue = value.trim().toLowerCase();
  if (!normalizedValue) {
    return false;
  }
  if (normalizedKey === 'monochrome') {
    return normalizedValue !== 'false';
  }
  if (normalizedKey === 'backgroundcolor' || normalizedKey === 'backgroundcolour') {
    return normalizedValue !== 'transparent';
  }
  return /colou?r$/.test(normalizedKey);
}

function hasColorRuleInText(segment: string): boolean {
  const parts = segment.split(/[;}]/);
  for (const part of parts) {
    const match = /^\s*([A-Za-z0-9_.-]+)\s*(?::|\s)\s*([^\s;'}]+)/.exec(part);
    if (match && isPaletteEntry(match[1] ?? '', match[2] ?? '')) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when a diagram explicitly defines custom colors via `skinparam`
 * (other than `backgroundColor transparent`), `skinparam monochrome`, or `<style>`
 * color rules, so automatic dark-mode overrides do not create illegible contrast
 * (such as light arrows on a custom light background).
 */
export function hasExplicitCustomPalette(source: string): boolean {
  const lines = stripPlantUmlComments(source).split(/\r\n|\r|\n/);
  let inStyleBlock = false;
  let skinparamDepth = 0;

  for (const line of lines) {
    if (inStyleBlock) {
      const closeIdx = line.search(/<\/style>/i);
      const slice = closeIdx >= 0 ? line.slice(0, closeIdx) : line;
      if (hasColorRuleInText(slice)) {
        return true;
      }
      if (closeIdx >= 0) {
        inStyleBlock = false;
      }
      continue;
    }

    if (/^\s*<style\b/i.test(line)) {
      const openEnd = line.indexOf('>') + 1;
      const closeIdx = line.search(/<\/style>/i);
      if (closeIdx >= openEnd) {
        if (hasColorRuleInText(line.slice(openEnd, closeIdx))) {
          return true;
        }
      } else {
        if (hasColorRuleInText(line.slice(openEnd))) {
          return true;
        }
        inStyleBlock = true;
      }
      continue;
    }

    if (skinparamDepth > 0) {
      const cleaned = line.replace(/[{}]/g, ';');
      if (hasColorRuleInText(cleaned)) {
        return true;
      }
      skinparamDepth = Math.max(0, skinparamDepth + countBraces(line));
      continue;
    }

    if (/^\s*skinparam\b/i.test(line)) {
      const rest = line.replace(/^\s*skinparam\b/i, '');
      const braceIdx = rest.indexOf('{');
      if (braceIdx >= 0) {
        const inlineBody = rest.slice(braceIdx + 1).replace(/}/g, ';');
        if (hasColorRuleInText(inlineBody)) {
          return true;
        }
        skinparamDepth = Math.max(0, countBraces(rest));
      } else {
        const match = /^\s*([A-Za-z0-9_.]+)\s+([^\s;']+)/.exec(rest);
        if (match && isPaletteEntry(match[1] ?? '', match[2] ?? '')) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Applies explicit theme precedence:
 * 1) Diagram's own `!theme` directive
 * 2) `defaultTheme` extension setting
 * 3) `autoDarkMode` native `{ dark: true }` when VS Code is in dark mode
 *    and the diagram does not define its own custom color palette
 */
export function resolveEffectiveRenderPlan(
  source: string,
  themeMode: ThemeMode,
  config: PreviewConfigPayload,
): EffectiveRenderPlan {
  const lines = source.split(/\r\n|\r|\n/);
  const maxSvgSize =
    typeof config.maxSvgSize === 'number' && Number.isFinite(config.maxSvgSize) && config.maxSvgSize >= 0
      ? Math.floor(config.maxSvgSize)
      : 8192;

  if (hasExplicitThemeDirective(source)) {
    return { lines, dark: false, maxSvgSize };
  }

  const defaultTheme = config.defaultTheme.trim();
  if (defaultTheme.length > 0) {
    const themeLine = `!theme ${defaultTheme}`;
    const firstNonEmptyIdx = lines.findIndex((line) => line.trim().length > 0);
    if (firstNonEmptyIdx >= 0 && START_DIRECTIVE_RE.test(lines[firstNonEmptyIdx] ?? '')) {
      lines.splice(firstNonEmptyIdx + 1, 0, themeLine);
    } else {
      lines.unshift(themeLine);
    }
    return { lines, dark: false, maxSvgSize };
  }

  return {
    lines,
    dark: themeMode === 'dark' && config.autoDarkMode && !hasExplicitCustomPalette(source),
    maxSvgSize,
  };
}

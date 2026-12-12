import type * as vscode from 'vscode';

export interface PreviewWebviewConfig {
  maxSvgSize: number;
  defaultTheme: string;
  autoDarkMode: boolean;
}

export interface PlantUmlSettings extends PreviewWebviewConfig {
  enabled: boolean;
  fenceLanguages: string[];
  enableLocalIncludes: boolean;
  includeMaxDepth: number;
}

export interface GithubMarkdownSettings {
  alerts: boolean;
  taskLists: boolean;
  footnotes: boolean;
  emoji: boolean;
}

export interface MarkdownPreviewKitConfig {
  plantuml: PlantUmlSettings;
  github: GithubMarkdownSettings;
}

export const DEFAULT_CONFIG: MarkdownPreviewKitConfig = {
  plantuml: {
    enabled: true,
    fenceLanguages: ['plantuml', 'puml'],
    maxSvgSize: 8192,
    defaultTheme: '',
    autoDarkMode: true,
    enableLocalIncludes: true,
    includeMaxDepth: 8,
  },
  github: {
    alerts: true,
    taskLists: true,
    footnotes: true,
    emoji: true,
  },
};

function readBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * Normalizes raw extension settings into bounded, validated config defaults.
 */
export function normalizeMarkdownPreviewKitConfig(raw: {
  plantuml?: Partial<Record<string, unknown>>;
  github?: Partial<Record<string, unknown>>;
}): MarkdownPreviewKitConfig {
  const p = raw.plantuml ?? {};
  const g = raw.github ?? {};

  const rawLangs = Array.isArray(p.fenceLanguages) ? p.fenceLanguages : [];
  const fenceLanguages = rawLangs
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0);

  const rawMaxSvg = p.maxSvgSize;
  const maxSvgSize =
    typeof rawMaxSvg === 'number' && Number.isFinite(rawMaxSvg) && rawMaxSvg >= 0
      ? Math.floor(rawMaxSvg)
      : DEFAULT_CONFIG.plantuml.maxSvgSize;

  const defaultTheme =
    typeof p.defaultTheme === 'string' ? p.defaultTheme.trim() : DEFAULT_CONFIG.plantuml.defaultTheme;

  const rawDepth = p.includeMaxDepth;
  const includeMaxDepth =
    typeof rawDepth === 'number' && Number.isFinite(rawDepth)
      ? Math.min(20, Math.max(1, Math.floor(rawDepth)))
      : DEFAULT_CONFIG.plantuml.includeMaxDepth;

  return {
    plantuml: {
      enabled: readBool(p.enabled, DEFAULT_CONFIG.plantuml.enabled),
      fenceLanguages:
        fenceLanguages.length > 0
          ? [...new Set(fenceLanguages)]
          : DEFAULT_CONFIG.plantuml.fenceLanguages,
      maxSvgSize,
      defaultTheme,
      autoDarkMode: readBool(p.autoDarkMode, DEFAULT_CONFIG.plantuml.autoDarkMode),
      enableLocalIncludes: readBool(
        p.enableLocalIncludes,
        DEFAULT_CONFIG.plantuml.enableLocalIncludes,
      ),
      includeMaxDepth,
    },
    github: {
      alerts: readBool(g.alerts, DEFAULT_CONFIG.github.alerts),
      taskLists: readBool(g.taskLists, DEFAULT_CONFIG.github.taskLists),
      footnotes: readBool(g.footnotes, DEFAULT_CONFIG.github.footnotes),
      emoji: readBool(g.emoji, DEFAULT_CONFIG.github.emoji),
    },
  };
}

/**
 * Reads `markdownPreviewKit.*` configuration from VS Code for an optional resource scope.
 */
export function getMarkdownPreviewKitConfig(
  vscodeApi: typeof vscode,
  scope?: vscode.ConfigurationScope,
): MarkdownPreviewKitConfig {
  const cfg = vscodeApi.workspace.getConfiguration('markdownPreviewKit', scope);
  return normalizeMarkdownPreviewKitConfig({
    plantuml: {
      enabled: cfg.get('plantuml.enabled'),
      fenceLanguages: cfg.get('plantuml.fenceLanguages'),
      maxSvgSize: cfg.get('plantuml.maxSvgSize'),
      defaultTheme: cfg.get('plantuml.defaultTheme'),
      autoDarkMode: cfg.get('plantuml.autoDarkMode'),
      enableLocalIncludes: cfg.get('plantuml.enableLocalIncludes'),
      includeMaxDepth: cfg.get('plantuml.includeMaxDepth'),
    },
    github: {
      alerts: cfg.get('github.alerts'),
      taskLists: cfg.get('github.taskLists'),
      footnotes: cfg.get('github.footnotes'),
      emoji: cfg.get('github.emoji'),
    },
  });
}

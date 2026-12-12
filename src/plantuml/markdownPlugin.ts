import * as path from 'node:path';
import type { MarkdownIt } from 'markdown-it';
import type * as vscode from 'vscode';
import type { PlantUmlSettings, PreviewWebviewConfig } from '../config';
import { resolveLocalIncludes, type IncludesPayload } from './includeResolver';

export interface MarkdownEnvLike {
  currentDocument?: vscode.Uri | { scheme?: string; fsPath?: string; toString(): string };
}

export interface PlantUmlPluginDeps {
  getSettings: (docUri?: vscode.Uri) => PlantUmlSettings;
  getAllowedRoot?: (docUri: vscode.Uri) => string | undefined;
  onDocumentIncludes?: (docUri: string, watchedPaths: string[]) => void;
}

const EMPTY_INCLUDES: IncludesPayload = {
  rootBase: '/__ws__/',
  files: {},
};

export function encodeUtf8Base64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isFileDocumentUri(
  uri: MarkdownEnvLike['currentDocument'],
): uri is vscode.Uri {
  return Boolean(
    uri &&
      typeof uri.scheme === 'string' &&
      uri.scheme === 'file' &&
      typeof uri.fsPath === 'string' &&
      uri.fsPath.length > 0,
  );
}

/**
 * Registers the PlantUML fence rule and per-render include watcher aggregation on markdown-it.
 */
export function applyPlantUmlPlugin(md: MarkdownIt, deps: PlantUmlPluginDeps): MarkdownIt {
  const defaultFence = md.renderer.rules.fence;
  const originalRender = md.renderer.render;
  const activeWatchedByEnv = new WeakMap<object, Set<string>>();

  md.renderer.render = function renderWithWatchSync(tokens, options, env) {
    const envObj = env && typeof env === 'object' ? (env as MarkdownEnvLike) : undefined;
    const docUri = envObj ? envObj.currentDocument : undefined;
    const isFileDoc = isFileDocumentUri(docUri);

    if (envObj && isFileDoc) {
      activeWatchedByEnv.set(envObj, new Set<string>());
    }

    try {
      return originalRender.call(this, tokens, options, env);
    } finally {
      if (envObj && isFileDoc && deps.onDocumentIncludes) {
        const watched = activeWatchedByEnv.get(envObj);
        activeWatchedByEnv.delete(envObj);
        deps.onDocumentIncludes(docUri.toString(), watched ? [...watched] : []);
      }
    }
  };

  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    if (!token) {
      return '';
    }

    const lang = token.info.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    const envObj = env && typeof env === 'object' ? (env as MarkdownEnvLike) : undefined;
    const docUri =
      envObj && isFileDocumentUri(envObj.currentDocument)
        ? envObj.currentDocument
        : undefined;

    const settings = deps.getSettings(docUri);
    if (!settings.enabled || !lang || !settings.fenceLanguages.includes(lang)) {
      if (defaultFence) {
        return defaultFence(tokens, idx, options, env, self);
      }
      return self.renderToken(tokens, idx, options);
    }

    let includesPayload: IncludesPayload = EMPTY_INCLUDES;
    if (settings.enableLocalIncludes && docUri) {
      const allowedRoot = deps.getAllowedRoot?.(docUri) ?? path.dirname(docUri.fsPath);
      const resolved = resolveLocalIncludes(token.content, docUri.fsPath, allowedRoot, {
        maxDepth: settings.includeMaxDepth,
      });
      includesPayload = resolved.payload;

      if (envObj) {
        const watched = activeWatchedByEnv.get(envObj);
        if (watched) {
          for (const watchedPath of resolved.watchedPaths) {
            watched.add(watchedPath);
          }
        }
      }
    }

    const webviewConfig: PreviewWebviewConfig = {
      maxSvgSize: settings.maxSvgSize,
      defaultTheme: settings.defaultTheme,
      autoDarkMode: settings.autoDarkMode,
    };

    const rawDataLine =
      token.attrGet('data-line') ?? (token.map && token.map.length > 0 ? token.map[0] : null);
    const lineAttr =
      rawDataLine !== null ? ` data-line="${escapeHtmlAttr(String(rawDataLine))}"` : '';

    return (
      `<div class="puml-preview code-line" dir="auto"${lineAttr}` +
      ` data-source="${encodeUtf8Base64(token.content)}"` +
      ` data-includes="${encodeUtf8Base64(JSON.stringify(includesPayload))}"` +
      ` data-config="${encodeUtf8Base64(JSON.stringify(webviewConfig))}">` +
      `Rendering PlantUML…</div>\n`
    );
  };

  return md;
}

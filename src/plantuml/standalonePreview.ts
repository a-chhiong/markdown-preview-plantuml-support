import * as crypto from 'node:crypto';
import * as path from 'node:path';
import type * as vscode from 'vscode';
import { getMarkdownPreviewKitConfig, type PreviewWebviewConfig } from '../config';
import { resolveLocalIncludes, type IncludesPayload } from './includeResolver';
import type { IncludeWatcherManager } from './includeWatcher';
import { encodeUtf8Base64 } from './markdownPlugin';

export const STANDALONE_PREVIEW_VIEW_TYPE = 'markdownPreviewKit.plantumlPreview';
export const PLANTUML_LANGUAGE_ID = 'plantuml';

const PLANTUML_EXTENSIONS = new Set(['.puml', '.plantuml', '.wsd', '.pu', '.iuml']);
const EMPTY_INCLUDES: IncludesPayload = { rootBase: '/__ws__/', files: {} };
const START_TAG_RE = /^\s*@start([a-z0-9_-]*)\b/i;
const END_TAG_RE = /^\s*@end([a-z0-9_-]*)\b/i;
const LIVE_UPDATE_DEBOUNCE_MS = 250;

export interface StandaloneDiagramBlockPayload {
  readonly sourceBase64: string;
  readonly includesBase64: string;
  readonly configBase64: string;
}

export interface StandaloneHtmlOptions {
  readonly title: string;
  readonly fileName: string;
  readonly cspSource: string;
  readonly previewCssUri: string;
  readonly previewJsUri: string;
  readonly nonce: string;
  readonly blocks: readonly StandaloneDiagramBlockPayload[];
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isFileDocumentUri(uri: vscode.Uri): boolean {
  return uri.scheme === 'file' && uri.fsPath.length > 0;
}

export function isPlantUmlDocument(doc: Pick<vscode.TextDocument, 'languageId' | 'fileName'>): boolean {
  if (doc.languageId === PLANTUML_LANGUAGE_ID) {
    return true;
  }
  const ext = path.extname(doc.fileName).toLowerCase();
  return PLANTUML_EXTENSIONS.has(ext);
}

/**
 * Extracts individual `@start...` / `@end...` diagram blocks from a standalone PlantUML file,
 * ignoring tags inside `'` line comments or `/' ... '/` block comments.
 * Falls back to the full source as a single block when no explicit `@start` tag is present.
 */
export function extractPlantUmlBlocks(source: string): string[] {
  const lines = source.split(/\r\n|\r|\n/);
  const blocks: string[] = [];
  let currentBlock: string[] | null = null;
  let inBlockComment = false;

  for (const line of lines) {
    let activeLine = line;
    if (inBlockComment) {
      const closeIdx = line.indexOf("'/");
      if (closeIdx < 0) {
        if (currentBlock) {
          currentBlock.push(line);
        }
        continue;
      }
      inBlockComment = false;
      activeLine = line.slice(closeIdx + 2);
    }

    const openIdx = activeLine.indexOf("/'");
    if (openIdx >= 0) {
      const closeAfter = activeLine.indexOf("'/", openIdx + 2);
      if (closeAfter < 0) {
        inBlockComment = true;
      }
    }

    const uncommented = activeLine.replace(/\/'[\s\S]*?(?:'\/|$)/g, '').trim();
    const isLineComment = uncommented.startsWith("'");

    if (!isLineComment && currentBlock === null && START_TAG_RE.test(uncommented)) {
      currentBlock = [line];
      continue;
    }

    if (currentBlock !== null) {
      currentBlock.push(line);
      if (!isLineComment && END_TAG_RE.test(uncommented)) {
        blocks.push(currentBlock.join('\n'));
        currentBlock = null;
      }
    }
  }

  if (currentBlock !== null) {
    blocks.push(currentBlock.join('\n'));
  }

  return blocks.length > 0 ? blocks : [source];
}

/**
 * Builds the Strict-CSP HTML shell for the standalone PlantUML WebviewPanel.
 */
export function buildStandalonePreviewHtml(options: StandaloneHtmlOptions): string {
  const escapedTitle = escapeHtml(options.title);
  const escapedFileName = escapeHtml(options.fileName);
  const csp = [
    "default-src 'none'",
    `img-src ${options.cspSource} data:`,
    `style-src ${options.cspSource} 'unsafe-inline'`,
    `font-src ${options.cspSource}`,
    `script-src 'nonce-${options.nonce}'`,
    "object-src 'none'",
    "base-uri 'none'",
  ].join('; ');

  const blocksHtml = options.blocks
    .map(
      (block) =>
        `<div class="puml-preview mpk-diagram-card" dir="auto"` +
        ` data-source="${escapeHtml(block.sourceBase64)}"` +
        ` data-includes="${escapeHtml(block.includesBase64)}"` +
        ` data-config="${escapeHtml(block.configBase64)}">Rendering PlantUML…</div>`,
    )
    .join('\n      ');

  return `<!DOCTYPE html>
<html lang="en" data-mpk-mode="standalone">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <title>${escapedTitle}</title>
  <link rel="stylesheet" href="${escapeHtml(options.previewCssUri)}" />
</head>
<body data-mpk-mode="standalone">
  <header class="mpk-toolbar" aria-label="PlantUML preview controls">
    <span class="mpk-toolbar-title" id="mpk-doc-title">${escapedFileName}</span>
    <div class="mpk-toolbar-actions">
      <button type="button" class="mpk-btn" id="mpk-zoom-out" title="Zoom out" aria-label="Zoom out">-</button>
      <button type="button" class="mpk-btn mpk-btn-zoom-reset" id="mpk-zoom-reset" title="Reset zoom">100%</button>
      <button type="button" class="mpk-btn" id="mpk-zoom-in" title="Zoom in" aria-label="Zoom in">+</button>
      <button type="button" class="mpk-btn mpk-btn-primary" id="mpk-export-svg" title="Export SVG">Export SVG</button>
    </div>
  </header>
  <main class="mpk-stage-container" id="mpk-standalone-root">
    ${blocksHtml}
  </main>
  <script nonce="${escapeHtml(options.nonce)}" src="${escapeHtml(options.previewJsUri)}"></script>
</body>
</html>`;
}

function getDocDisplayName(doc: vscode.TextDocument): string {
  const base = path.basename(doc.fileName);
  return base.length > 0 ? base : 'PlantUML Preview';
}

function getWatchKey(uri: vscode.Uri): string {
  return `standalone:${uri.toString()}`;
}

/**
 * Manages the reusable standalone PlantUML WebviewPanel, live document/include refreshes,
 * and SVG export requests.
 */
export class PlantUmlStandalonePreviewManager implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private currentDocUri: vscode.Uri | undefined;
  private updateTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  public constructor(
    private readonly vscodeApi: typeof vscode,
    private readonly extensionUri: vscode.Uri,
    private readonly watcherManager: IncludeWatcherManager,
  ) {}

  public async showPreview(
    doc: vscode.TextDocument,
    viewColumn: vscode.ViewColumn,
  ): Promise<void> {
    if (this.disposed) {
      return;
    }

    const previousKey = this.currentDocUri ? getWatchKey(this.currentDocUri) : undefined;
    this.currentDocUri = doc.uri;
    if (previousKey && previousKey !== getWatchKey(doc.uri)) {
      this.watcherManager.removeDocument(previousKey);
    }

    const displayName = getDocDisplayName(doc);
    if (!this.panel) {
      const distUri = this.vscodeApi.Uri.joinPath(this.extensionUri, 'dist');
      const panel = this.vscodeApi.window.createWebviewPanel(
        STANDALONE_PREVIEW_VIEW_TYPE,
        `Preview ${displayName}`,
        { viewColumn, preserveFocus: viewColumn === this.vscodeApi.ViewColumn.Beside },
        {
          enableScripts: true,
          retainContextWhenHidden: true,
          localResourceRoots: [distUri],
        },
      );

      panel.iconPath = this.vscodeApi.Uri.joinPath(this.extensionUri, 'assets', 'icon.png');
      panel.onDidDispose(() => this.handlePanelDisposed());
      panel.webview.onDidReceiveMessage((msg) => {
        void this.handleWebviewMessage(msg);
      });

      this.panel = panel;
      const blocks = this.buildBlocksPayload(doc);
      panel.webview.html = buildStandalonePreviewHtml({
        title: `Preview ${displayName}`,
        fileName: displayName,
        cspSource: panel.webview.cspSource,
        previewCssUri: panel.webview
          .asWebviewUri(this.vscodeApi.Uri.joinPath(distUri, 'preview.css'))
          .toString(),
        previewJsUri: panel.webview
          .asWebviewUri(this.vscodeApi.Uri.joinPath(distUri, 'preview.js'))
          .toString(),
        nonce: crypto.randomBytes(16).toString('base64'),
        blocks,
      });
      return;
    }

    this.panel.title = `Preview ${displayName}`;
    this.panel.reveal(viewColumn, viewColumn === this.vscodeApi.ViewColumn.Beside);
    await this.postDiagramUpdate(doc);
  }

  public async showSource(): Promise<void> {
    if (!this.currentDocUri) {
      return;
    }
    const existingEditor = this.vscodeApi.window.visibleTextEditors.find(
      (editor) => editor.document.uri.toString() === this.currentDocUri?.toString(),
    );
    const doc = await this.vscodeApi.workspace.openTextDocument(this.currentDocUri);
    await this.vscodeApi.window.showTextDocument(doc, {
      viewColumn: existingEditor?.viewColumn ?? this.vscodeApi.ViewColumn.One,
      preserveFocus: false,
    });
  }

  public async requestExportSvg(): Promise<void> {
    if (!this.panel) {
      const activeDoc = this.vscodeApi.window.activeTextEditor?.document;
      if (activeDoc && isPlantUmlDocument(activeDoc)) {
        await this.showPreview(activeDoc, this.vscodeApi.ViewColumn.Beside);
      } else {
        void this.vscodeApi.window.showInformationMessage(
          'Open a PlantUML preview before exporting SVG.',
        );
        return;
      }
    }
    await this.panel?.webview.postMessage({ type: 'requestExportSvg' });
  }

  public handleDocumentChanged(doc: vscode.TextDocument): void {
    if (!this.panel || !this.currentDocUri) {
      return;
    }
    if (doc.uri.toString() !== this.currentDocUri.toString()) {
      return;
    }
    this.scheduleUpdate(doc);
  }

  public handleActiveEditorChanged(editor: vscode.TextEditor | undefined): void {
    if (!this.panel || !editor || !isPlantUmlDocument(editor.document)) {
      return;
    }
    if (editor.document.uri.toString() === this.currentDocUri?.toString()) {
      return;
    }
    const prevKey = this.currentDocUri ? getWatchKey(this.currentDocUri) : undefined;
    this.currentDocUri = editor.document.uri;
    if (prevKey) {
      this.watcherManager.removeDocument(prevKey);
    }
    this.panel.title = `Preview ${getDocDisplayName(editor.document)}`;
    void this.postDiagramUpdate(editor.document);
  }

  public refreshIfOpen(): void {
    if (!this.panel || !this.currentDocUri) {
      return;
    }
    const targetUri = this.currentDocUri;
    const openDoc = this.vscodeApi.workspace.textDocuments.find(
      (d) => d.uri.toString() === targetUri.toString(),
    );
    if (openDoc) {
      void this.postDiagramUpdate(openDoc);
      return;
    }
    void this.vscodeApi.workspace.openTextDocument(targetUri).then(
      (doc) => this.postDiagramUpdate(doc),
      () => undefined,
    );
  }

  public dispose(): void {
    this.disposed = true;
    this.clearTimer();
    if (this.currentDocUri) {
      this.watcherManager.removeDocument(getWatchKey(this.currentDocUri));
      this.currentDocUri = undefined;
    }
    this.panel?.dispose();
    this.panel = undefined;
  }

  private scheduleUpdate(doc: vscode.TextDocument): void {
    this.clearTimer();
    this.updateTimer = setTimeout(() => {
      this.updateTimer = undefined;
      if (!this.disposed && this.panel && this.currentDocUri?.toString() === doc.uri.toString()) {
        void this.postDiagramUpdate(doc);
      }
    }, LIVE_UPDATE_DEBOUNCE_MS);
  }

  private clearTimer(): void {
    if (this.updateTimer !== undefined) {
      clearTimeout(this.updateTimer);
      this.updateTimer = undefined;
    }
  }

  private handlePanelDisposed(): void {
    this.clearTimer();
    if (this.currentDocUri) {
      this.watcherManager.removeDocument(getWatchKey(this.currentDocUri));
    }
    this.panel = undefined;
    this.currentDocUri = undefined;
  }

  private async postDiagramUpdate(doc: vscode.TextDocument): Promise<void> {
    if (!this.panel || this.disposed) {
      return;
    }
    const blocks = this.buildBlocksPayload(doc);
    await this.panel.webview.postMessage({
      type: 'updateDiagram',
      fileName: getDocDisplayName(doc),
      blocks,
    });
  }

  private buildBlocksPayload(doc: vscode.TextDocument): StandaloneDiagramBlockPayload[] {
    const settings = getMarkdownPreviewKitConfig(this.vscodeApi, doc.uri).plantuml;
    const webviewConfig: PreviewWebviewConfig = {
      maxSvgSize: settings.maxSvgSize,
      defaultTheme: settings.defaultTheme,
      autoDarkMode: settings.autoDarkMode,
    };
    const configBase64 = encodeUtf8Base64(JSON.stringify(webviewConfig));

    const rawBlocks = extractPlantUmlBlocks(doc.getText());
    const watchedAll = new Set<string>();
    const isFileDoc = isFileDocumentUri(doc.uri);
    const folder = isFileDoc ? this.vscodeApi.workspace.getWorkspaceFolder(doc.uri) : undefined;
    const allowedRoot = isFileDoc
      ? folder?.uri.fsPath ?? path.dirname(doc.uri.fsPath)
      : undefined;

    const payloads = rawBlocks.map((blockSource) => {
      let includesPayload: IncludesPayload = EMPTY_INCLUDES;
      if (settings.enableLocalIncludes && isFileDoc && allowedRoot) {
        const resolved = resolveLocalIncludes(blockSource, doc.uri.fsPath, allowedRoot, {
          maxDepth: settings.includeMaxDepth,
        });
        includesPayload = resolved.payload;
        for (const watchedPath of resolved.watchedPaths) {
          watchedAll.add(watchedPath);
        }
      }

      return {
        sourceBase64: encodeUtf8Base64(blockSource),
        includesBase64: encodeUtf8Base64(JSON.stringify(includesPayload)),
        configBase64,
      };
    });

    if (isFileDoc) {
      this.watcherManager.syncDocumentIncludes(getWatchKey(doc.uri), [...watchedAll]);
    } else {
      this.watcherManager.removeDocument(getWatchKey(doc.uri));
    }

    return payloads;
  }

  private async handleWebviewMessage(rawMsg: unknown): Promise<void> {
    if (!rawMsg || typeof rawMsg !== 'object') {
      return;
    }
    const msg = rawMsg as { type?: unknown; svgs?: unknown };
    if (msg.type !== 'exportSvgResult' || !Array.isArray(msg.svgs)) {
      return;
    }
    const svgs = msg.svgs.filter((item): item is string => typeof item === 'string' && item.length > 0);
    if (svgs.length === 0) {
      void this.vscodeApi.window.showInformationMessage(
        'No rendered PlantUML SVG is available to export yet.',
      );
      return;
    }

    let selectedSvg = svgs[0];
    let diagramSuffix = '';
    if (svgs.length > 1) {
      const picks = svgs.map((_, idx) => ({
        label: `Diagram ${idx + 1}`,
        index: idx,
      }));
      const picked = await this.vscodeApi.window.showQuickPick(picks, {
        placeHolder: 'Select which PlantUML diagram to export as SVG',
      });
      if (!picked) {
        return;
      }
      selectedSvg = svgs[picked.index];
      diagramSuffix = `-${picked.index + 1}`;
    }

    if (!selectedSvg) {
      return;
    }

    const baseUri = this.currentDocUri;
    let defaultUri: vscode.Uri | undefined;
    if (baseUri && isFileDocumentUri(baseUri)) {
      const parsed = path.parse(baseUri.fsPath);
      const suggestedPath = path.join(parsed.dir, `${parsed.name}${diagramSuffix}.svg`);
      defaultUri = this.vscodeApi.Uri.file(suggestedPath);
    }

    const targetUri = await this.vscodeApi.window.showSaveDialog({
      defaultUri,
      filters: { 'SVG Image': ['svg'] },
      saveLabel: 'Export SVG',
    });
    if (!targetUri) {
      return;
    }

    const content = Buffer.from(selectedSvg, 'utf8');
    await this.vscodeApi.workspace.fs.writeFile(targetUri, content);
    void this.vscodeApi.window.showInformationMessage(
      `Exported PlantUML SVG to ${path.basename(targetUri.fsPath)}.`,
    );
  }
}

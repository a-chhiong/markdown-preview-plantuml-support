import * as path from 'node:path';
import type { MarkdownIt } from 'markdown-it';
import * as vscode from 'vscode';
import { getMarkdownPreviewKitConfig } from './config';
import { applyGithubMarkdownPlugin } from './github/markdownPlugin';
import { ConflictNotifier, SUPPRESSED_CONFLICT_IDS_KEY } from './plantuml/conflictDetector';
import { createVsCodeWatcherFactory, IncludeWatcherManager } from './plantuml/includeWatcher';
import { applyPlantUmlPlugin } from './plantuml/markdownPlugin';
import {
  isPlantUmlDocument,
  PlantUmlStandalonePreviewManager,
} from './plantuml/standalonePreview';

function refreshMarkdownPreview(): void {
  void vscode.commands.executeCommand('markdown.preview.refresh');
}

export function activate(context: vscode.ExtensionContext): {
  extendMarkdownIt: (md: MarkdownIt) => MarkdownIt;
} {
  let standalonePreview: PlantUmlStandalonePreviewManager | undefined;

  function refreshAllPreviews(): void {
    refreshMarkdownPreview();
    standalonePreview?.refreshIfOpen();
  }

  const watcherManager = new IncludeWatcherManager(
    createVsCodeWatcherFactory(vscode),
    refreshAllPreviews,
  );
  context.subscriptions.push(watcherManager);

  standalonePreview = new PlantUmlStandalonePreviewManager(
    vscode,
    context.extensionUri,
    watcherManager,
  );
  context.subscriptions.push(standalonePreview);

  context.subscriptions.push(
    vscode.workspace.onDidCloseTextDocument((doc) => {
      watcherManager.removeDocument(doc.uri.toString());
    }),
  );

  const conflictNotifier = new ConflictNotifier({
    selfId: context.extension.id,
    isPlantUmlEnabled: () => getMarkdownPreviewKitConfig(vscode).plantuml.enabled,
    getExtensions: () => vscode.extensions.all,
    getSuppressedIds: () => context.globalState.get<string[]>(SUPPRESSED_CONFLICT_IDS_KEY, []),
    setSuppressedIds: (ids) => context.globalState.update(SUPPRESSED_CONFLICT_IDS_KEY, ids),
    showWarningMessage: (message, ...items) =>
      vscode.window.showWarningMessage(message, ...items),
    openExtension: (extensionId) => vscode.commands.executeCommand('extension.open', extensionId),
  });

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('markdownPreviewKit')) {
        refreshAllPreviews();
        if (event.affectsConfiguration('markdownPreviewKit.plantuml.enabled')) {
          void conflictNotifier.checkAndNotify();
        }
      }
    }),
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((event) => {
      standalonePreview?.handleDocumentChanged(event.document);
    }),
  );

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      standalonePreview?.handleActiveEditorChanged(editor);
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('markdownPreviewKit.plantuml.showPreviewToSide', async (resourceUri?: vscode.Uri) => {
      const doc = await resolveTargetPlantUmlDocument(resourceUri);
      if (doc) {
        await standalonePreview?.showPreview(doc, vscode.ViewColumn.Beside);
      }
    }),
    vscode.commands.registerCommand('markdownPreviewKit.plantuml.showPreview', async (resourceUri?: vscode.Uri) => {
      const doc = await resolveTargetPlantUmlDocument(resourceUri);
      if (doc) {
        await standalonePreview?.showPreview(doc, vscode.ViewColumn.Active);
      }
    }),
    vscode.commands.registerCommand('markdownPreviewKit.plantuml.showSource', async () => {
      await standalonePreview?.showSource();
    }),
    vscode.commands.registerCommand('markdownPreviewKit.plantuml.exportSvg', async () => {
      await standalonePreview?.requestExportSvg();
    }),
    vscode.commands.registerCommand('markdownPreviewKit.plantuml.zoomIn', async () => {
      await standalonePreview?.zoomIn();
    }),
    vscode.commands.registerCommand('markdownPreviewKit.plantuml.zoomOut', async () => {
      await standalonePreview?.zoomOut();
    }),
    vscode.commands.registerCommand('markdownPreviewKit.plantuml.resetZoom', async () => {
      await standalonePreview?.resetZoom();
    }),
  );

  context.subscriptions.push(
    vscode.extensions.onDidChange(() => {
      void conflictNotifier.checkAndNotify();
    }),
  );

  void conflictNotifier.checkAndNotify();

  return {
    extendMarkdownIt(md: MarkdownIt): MarkdownIt {
      applyPlantUmlPlugin(md, {
        getSettings: (docUri) => getMarkdownPreviewKitConfig(vscode, docUri).plantuml,
        getAllowedRoot: (docUri) => {
          const folder = vscode.workspace.getWorkspaceFolder(docUri);
          return folder ? folder.uri.fsPath : path.dirname(docUri.fsPath);
        },
        onDocumentIncludes: (docUri, watchedPaths) => {
          watcherManager.syncDocumentIncludes(docUri, watchedPaths);
        },
      });

      applyGithubMarkdownPlugin(md, {
        getSettings: (docUri) => getMarkdownPreviewKitConfig(vscode, docUri).github,
      });

      return md;
    },
  };
}

export function deactivate(): void {}

async function resolveTargetPlantUmlDocument(
  resourceUri?: vscode.Uri,
): Promise<vscode.TextDocument | undefined> {
  if (resourceUri) {
    try {
      return await vscode.workspace.openTextDocument(resourceUri);
    } catch {
      return undefined;
    }
  }
  const activeDoc = vscode.window.activeTextEditor?.document;
  if (activeDoc && isPlantUmlDocument(activeDoc)) {
    return activeDoc;
  }
  void vscode.window.showInformationMessage('Open a PlantUML (.puml) file to preview it.');
  return undefined;
}

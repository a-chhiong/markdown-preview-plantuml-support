import * as path from 'node:path';
import type { MarkdownIt } from 'markdown-it';
import * as vscode from 'vscode';
import { getMarkdownPreviewKitConfig } from './config';
import { applyGithubMarkdownPlugin } from './github/markdownPlugin';
import { ConflictNotifier, SUPPRESSED_CONFLICT_IDS_KEY } from './plantuml/conflictDetector';
import { createVsCodeWatcherFactory, IncludeWatcherManager } from './plantuml/includeWatcher';
import { applyPlantUmlPlugin } from './plantuml/markdownPlugin';

function refreshMarkdownPreview(): void {
  void vscode.commands.executeCommand('markdown.preview.refresh');
}

export function activate(context: vscode.ExtensionContext): {
  extendMarkdownIt: (md: MarkdownIt) => MarkdownIt;
} {
  const watcherManager = new IncludeWatcherManager(
    createVsCodeWatcherFactory(vscode),
    refreshMarkdownPreview,
  );
  context.subscriptions.push(watcherManager);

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
        refreshMarkdownPreview();
        if (event.affectsConfiguration('markdownPreviewKit.plantuml.enabled')) {
          void conflictNotifier.checkAndNotify();
        }
      }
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

import * as path from 'node:path';
import type { MarkdownIt } from 'markdown-it';
import * as vscode from 'vscode';
import { getMarkdownPreviewKitConfig } from './config';
import { applyGithubMarkdownPlugin } from './github/markdownPlugin';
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

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('markdownPreviewKit')) {
        refreshMarkdownPreview();
      }
    }),
  );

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

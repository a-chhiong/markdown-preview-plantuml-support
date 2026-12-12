import * as path from 'node:path';
import type * as vscode from 'vscode';

export interface WatcherLike {
  dispose(): void;
}

export type CreateWatcherFn = (canonicalPath: string, onTrigger: () => void) => WatcherLike;

interface TrackedWatcher {
  watcher: WatcherLike;
  refs: number;
}

const DEFAULT_DEBOUNCE_MS = 200;

/**
 * Manages deduplicated file watchers across open Markdown documents so local `!include`
 * edits trigger debounced preview refreshes without leaking watchers.
 */
export class IncludeWatcherManager implements vscode.Disposable {
  private readonly docIncludes = new Map<string, Set<string>>();
  private readonly watchersByPath = new Map<string, TrackedWatcher>();
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  public constructor(
    private readonly createWatcher: CreateWatcherFn,
    private readonly onRefresh: () => void,
    private readonly debounceMs: number = DEFAULT_DEBOUNCE_MS,
  ) {}

  public syncDocumentIncludes(docUri: string, canonicalPaths: readonly string[]): void {
    if (this.disposed) {
      return;
    }

    const nextSet = new Set(canonicalPaths);
    const prevSet = this.docIncludes.get(docUri) ?? new Set<string>();

    for (const oldPath of prevSet) {
      if (!nextSet.has(oldPath)) {
        this.releasePath(oldPath);
      }
    }

    for (const nextPath of nextSet) {
      if (!prevSet.has(nextPath)) {
        this.retainPath(nextPath);
      }
    }

    if (nextSet.size === 0) {
      this.docIncludes.delete(docUri);
    } else {
      this.docIncludes.set(docUri, nextSet);
    }
  }

  public removeDocument(docUri: string): void {
    const prevSet = this.docIncludes.get(docUri);
    if (!prevSet) {
      return;
    }
    for (const oldPath of prevSet) {
      this.releasePath(oldPath);
    }
    this.docIncludes.delete(docUri);
  }

  public get activeWatcherCount(): number {
    return this.watchersByPath.size;
  }

  public dispose(): void {
    this.disposed = true;
    if (this.debounceTimer !== undefined) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
    }
    for (const entry of this.watchersByPath.values()) {
      entry.watcher.dispose();
    }
    this.watchersByPath.clear();
    this.docIncludes.clear();
  }

  private retainPath(canonicalPath: string): void {
    const existing = this.watchersByPath.get(canonicalPath);
    if (existing) {
      existing.refs += 1;
      return;
    }
    const watcher = this.createWatcher(canonicalPath, () => this.scheduleRefresh());
    this.watchersByPath.set(canonicalPath, { watcher, refs: 1 });
  }

  private releasePath(canonicalPath: string): void {
    const existing = this.watchersByPath.get(canonicalPath);
    if (!existing) {
      return;
    }
    existing.refs -= 1;
    if (existing.refs <= 0) {
      existing.watcher.dispose();
      this.watchersByPath.delete(canonicalPath);
    }
  }

  private scheduleRefresh(): void {
    if (this.disposed) {
      return;
    }
    if (this.debounceTimer !== undefined) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = undefined;
      if (!this.disposed) {
        this.onRefresh();
      }
    }, this.debounceMs);
  }
}

/**
 * Creates a VS Code FileSystemWatcher factory bound to a specific file's directory and basename.
 */
export function createVsCodeWatcherFactory(vscodeApi: typeof vscode): CreateWatcherFn {
  return (canonicalPath: string, onTrigger: () => void): WatcherLike => {
    const pattern = new vscodeApi.RelativePattern(
      vscodeApi.Uri.file(path.dirname(canonicalPath)),
      path.basename(canonicalPath),
    );
    const watcher = vscodeApi.workspace.createFileSystemWatcher(pattern);
    const d1 = watcher.onDidChange(onTrigger);
    const d2 = watcher.onDidCreate(onTrigger);
    const d3 = watcher.onDidDelete(onTrigger);
    return {
      dispose() {
        d1.dispose();
        d2.dispose();
        d3.dispose();
        watcher.dispose();
      },
    };
  };
}

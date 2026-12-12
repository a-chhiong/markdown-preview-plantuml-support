import { afterEach, describe, expect, it, vi } from 'vitest';
import { IncludeWatcherManager } from '../src/plantuml/includeWatcher';

describe('IncludeWatcherManager', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('deduplicates watchers across documents, refcounts removals, and debounces refresh', () => {
    vi.useFakeTimers();

    const triggers = new Map<string, () => void>();
    const disposed: string[] = [];
    const onRefresh = vi.fn();

    const manager = new IncludeWatcherManager(
      (canonicalPath, onTrigger) => {
        triggers.set(canonicalPath, onTrigger);
        return {
          dispose() {
            disposed.push(canonicalPath);
            triggers.delete(canonicalPath);
          },
        };
      },
      onRefresh,
      200,
    );

    manager.syncDocumentIncludes('doc1', ['/ws/a.puml', '/ws/shared.puml']);
    manager.syncDocumentIncludes('doc2', ['/ws/shared.puml']);
    expect(manager.activeWatcherCount).toBe(2);

    // Burst file events coalesce into a single debounced refresh
    triggers.get('/ws/shared.puml')?.();
    triggers.get('/ws/shared.puml')?.();
    vi.advanceTimersByTime(199);
    expect(onRefresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);

    // Updating doc1 removes /ws/a.puml but keeps /ws/shared.puml because doc2 retains it
    manager.syncDocumentIncludes('doc1', []);
    expect(disposed).toEqual(['/ws/a.puml']);
    expect(manager.activeWatcherCount).toBe(1);

    // Removing doc2 releases /ws/shared.puml
    manager.removeDocument('doc2');
    expect(disposed).toEqual(['/ws/a.puml', '/ws/shared.puml']);
    expect(manager.activeWatcherCount).toBe(0);

    manager.dispose();
  });
});

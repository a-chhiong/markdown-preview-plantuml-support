export interface ExtensionLike {
  readonly id: string;
  readonly packageJSON?: unknown;
}

export interface ConflictingExtensionInfo {
  readonly id: string;
  readonly displayName: string;
}

const KNOWN_CONFLICTING_EXTENSION_IDS = new Set<string>(['jebbs.plantuml']);

function readPackageRecord(packageJSON: unknown): Record<string, unknown> | undefined {
  return packageJSON && typeof packageJSON === 'object'
    ? (packageJSON as Record<string, unknown>)
    : undefined;
}

function contributesMarkdownItPlugin(pkg: Record<string, unknown> | undefined): boolean {
  const contributes = pkg?.contributes;
  if (!contributes || typeof contributes !== 'object') {
    return false;
  }
  return Boolean((contributes as Record<string, unknown>)['markdown.markdownItPlugins']);
}

function readDisplayName(pkg: Record<string, unknown> | undefined, fallbackId: string): string {
  const displayName = pkg?.displayName;
  if (typeof displayName === 'string' && displayName.trim().length > 0 && !displayName.startsWith('%')) {
    return displayName.trim();
  }
  const name = pkg?.name;
  if (typeof name === 'string' && name.trim().length > 0) {
    return name.trim();
  }
  return fallbackId;
}

/**
 * Finds enabled extensions that register `markdown.markdownItPlugins` for PlantUML and
 * therefore intercept `plantuml`/`puml` fences before or after Markdown Preview Kit.
 */
export function findConflictingPlantUmlExtensions(
  extensions: readonly ExtensionLike[],
  selfId: string,
): ConflictingExtensionInfo[] {
  const normalizedSelfId = selfId.toLowerCase();
  const conflicts: ConflictingExtensionInfo[] = [];
  const seen = new Set<string>();

  for (const ext of extensions) {
    const normalizedId = ext.id.toLowerCase();
    if (!normalizedId || normalizedId === normalizedSelfId || seen.has(normalizedId)) {
      continue;
    }

    const pkg = readPackageRecord(ext.packageJSON);
    if (!contributesMarkdownItPlugin(pkg)) {
      continue;
    }

    const isPlantUmlConflict =
      KNOWN_CONFLICTING_EXTENSION_IDS.has(normalizedId) || normalizedId.includes('plantuml');
    if (!isPlantUmlConflict) {
      continue;
    }

    seen.add(normalizedId);
    conflicts.push({
      id: ext.id,
      displayName: readDisplayName(pkg, ext.id),
    });
  }

  return conflicts;
}

export interface ConflictNotifierDeps {
  readonly selfId: string;
  readonly isPlantUmlEnabled: () => boolean;
  readonly getExtensions: () => readonly ExtensionLike[];
  readonly getSuppressedIds: () => readonly string[];
  readonly setSuppressedIds: (ids: readonly string[]) => Thenable<void> | Promise<void> | void;
  readonly showWarningMessage: (
    message: string,
    ...items: string[]
  ) => Thenable<string | undefined> | Promise<string | undefined>;
  readonly openExtension: (extensionId: string) => Thenable<unknown> | Promise<unknown>;
}

export const SUPPRESSED_CONFLICT_IDS_KEY = 'markdownPreviewKit.suppressedConflictIds';
export const ACTION_OPEN_EXTENSION = 'Open Extension';
export const ACTION_DONT_SHOW_AGAIN = "Don't Show Again";

/**
 * Checks for conflicting enabled PlantUML Markdown extensions and prompts at most once per
 * window session (respecting persistent "Don't Show Again" suppression).
 */
export class ConflictNotifier {
  private readonly warnedInSession = new Set<string>();
  private checkInFlight = false;

  public constructor(private readonly deps: ConflictNotifierDeps) {}

  public async checkAndNotify(): Promise<void> {
    if (this.checkInFlight || !this.deps.isPlantUmlEnabled()) {
      return;
    }

    const suppressed = new Set(this.deps.getSuppressedIds().map((id) => id.toLowerCase()));
    const activeConflicts = findConflictingPlantUmlExtensions(
      this.deps.getExtensions(),
      this.deps.selfId,
    ).filter((ext) => {
      const lowerId = ext.id.toLowerCase();
      return !suppressed.has(lowerId) && !this.warnedInSession.has(lowerId);
    });

    if (activeConflicts.length === 0) {
      return;
    }

    for (const conflict of activeConflicts) {
      this.warnedInSession.add(conflict.id.toLowerCase());
    }

    const primary = activeConflicts[0]!;
    const conflictLabels = activeConflicts
      .map((ext) => (ext.displayName === ext.id ? ext.id : `${ext.displayName} (${ext.id})`))
      .join(', ');

    const message =
      `PlantUML rendering in Markdown Preview is intercepted by ${conflictLabels}. ` +
      `Disable or uninstall it to use Markdown Preview Kit's offline PlantUML renderer.`;

    this.checkInFlight = true;
    try {
      const choice = await this.deps.showWarningMessage(
        message,
        ACTION_OPEN_EXTENSION,
        ACTION_DONT_SHOW_AGAIN,
      );

      if (choice === ACTION_OPEN_EXTENSION) {
        await this.deps.openExtension(primary.id);
      } else if (choice === ACTION_DONT_SHOW_AGAIN) {
        const merged = new Set([
          ...suppressed,
          ...activeConflicts.map((ext) => ext.id.toLowerCase()),
        ]);
        await this.deps.setSuppressedIds([...merged]);
      }
    } catch {
      // Ignore UI prompt or command cancellation errors so extension activation never fails.
    } finally {
      this.checkInFlight = false;
    }
  }
}

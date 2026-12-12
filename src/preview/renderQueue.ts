export interface IncludesPayload {
  rootBase: string;
  files: Record<string, string>;
  caseInsensitive?: boolean;
}

export interface PlantUmlRenderOptions {
  dark?: boolean;
  maxSvgSize?: number;
}

export type PlantUmlRenderToStringFn = (
  lines: string[],
  onSuccess: (svg: string) => void,
  onError: (message: string) => void,
  options?: PlantUmlRenderOptions,
) => void;

export type RenderOutcome =
  | { ok: true; svg: string }
  | { ok: false; error: string };

export interface RenderJob {
  el: HTMLElement;
  key: string;
  lines: string[];
  options: PlantUmlRenderOptions;
  includes: IncludesPayload;
  shouldSkip: () => boolean;
  onComplete: (outcome: RenderOutcome) => void;
}

type PlantUmlFileLoaderFn = (
  reqPath: string,
  from: string | null,
  ok: (id: string, text: string) => void,
  err: (reason: string) => void,
  request?: { kind?: string },
) => void;

/**
 * Resolves a local `!include` or `!theme ... from` path against `from` (or `rootBase`)
 * within the pre-resolved virtual workspace map.
 */
export function resolveVirtualIncludePath(
  reqPath: string,
  from: string | null,
  payload: IncludesPayload,
): { id: string; text: string } | null {
  const baseDir = from === null ? payload.rootBase : from.replace(/[^/]*$/, '');
  const normalizedBase = baseDir.endsWith('/') ? baseDir : `${baseDir}/`;

  let resolvedPath: string;
  try {
    resolvedPath = new URL(reqPath.replace(/\\/g, '/'), `file://${normalizedBase}`).pathname;
  } catch {
    return null;
  }

  if (Object.prototype.hasOwnProperty.call(payload.files, resolvedPath)) {
    const text = payload.files[resolvedPath];
    return typeof text === 'string' ? { id: resolvedPath, text } : null;
  }

  if (payload.caseInsensitive) {
    const lowerTarget = resolvedPath.toLowerCase();
    for (const [key, text] of Object.entries(payload.files)) {
      if (key.toLowerCase() === lowerTarget) {
        return { id: key, text };
      }
    }
  }

  return null;
}

/**
 * Single-concurrency async render queue that isolates `globalThis.PLANTUML_FILE_LOADER`
 * per job and coalesces/cancels superseded edits on the same host element.
 */
export class RenderQueue {
  private readonly pendingByEl = new Map<HTMLElement, RenderJob>();
  private readonly queueOrder: HTMLElement[] = [];
  private running = false;

  public constructor(private readonly renderToString: PlantUmlRenderToStringFn) {}

  public enqueue(job: RenderJob): void {
    const alreadyQueued = this.pendingByEl.has(job.el);
    this.pendingByEl.set(job.el, job);
    if (!alreadyQueued) {
      this.queueOrder.push(job.el);
    }
    if (!this.running) {
      void this.drain();
    }
  }

  public get pendingCount(): number {
    return this.pendingByEl.size;
  }

  private async drain(): Promise<void> {
    this.running = true;
    try {
      while (this.queueOrder.length > 0) {
        const el = this.queueOrder.shift();
        if (!el) {
          continue;
        }
        const job = this.pendingByEl.get(el);
        this.pendingByEl.delete(el);
        if (!job || job.shouldSkip()) {
          continue;
        }

        const outcome = await this.runScopedJob(job);
        if (!job.shouldSkip()) {
          job.onComplete(outcome);
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async runScopedJob(job: RenderJob): Promise<RenderOutcome> {
    const globalObj = globalThis as { PLANTUML_FILE_LOADER?: PlantUmlFileLoaderFn };
    const loader: PlantUmlFileLoaderFn = (reqPath, from, ok, err) => {
      const hit = resolveVirtualIncludePath(reqPath, from, job.includes);
      if (hit) {
        ok(hit.id, hit.text);
      } else {
        err(`Include file not found or outside workspace: ${reqPath}`);
      }
    };

    globalObj.PLANTUML_FILE_LOADER = loader;
    try {
      return await new Promise<RenderOutcome>((resolve) => {
        let settled = false;
        const finish = (outcome: RenderOutcome): void => {
          if (settled) {
            return;
          }
          settled = true;
          resolve(outcome);
        };

        try {
          this.renderToString(
            job.lines,
            (svg) => finish({ ok: true, svg }),
            (message) => finish({ ok: false, error: String(message) }),
            job.options,
          );
        } catch (err) {
          finish({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });
    } finally {
      globalObj.PLANTUML_FILE_LOADER = undefined;
    }
  }
}

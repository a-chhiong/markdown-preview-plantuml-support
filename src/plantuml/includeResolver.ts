import * as fs from 'node:fs';
import * as path from 'node:path';

export interface IncludesPayload {
  /** Virtual POSIX base path of the Markdown document's directory (e.g. '/__ws__/examples/'). */
  rootBase: string;
  /** Map of virtual POSIX path (e.g. '/__ws__/examples/shared.puml') -> file contents. */
  files: Record<string, string>;
  /** True on case-insensitive hosts (Windows, macOS) so webview loader can match casing variants. */
  caseInsensitive?: boolean;
}

const realpathNative = fs.realpathSync.native ?? fs.realpathSync;

export interface ResolveIncludesResult {
  payload: IncludesPayload;
  watchedPaths: string[];
}

export interface ResolveIncludesOptions {
  maxDepth?: number;
  maxTotalBytes?: number;
}

const DEFAULT_MAX_DEPTH = 8;
const DEFAULT_MAX_TOTAL_BYTES = 512 * 1024;
const VIRTUAL_WS_PREFIX = '/__ws__/';

const BLOCK_COMMENT_RE = /\/'[\s\S]*?'\//g;
const LINE_COMMENT_RE = /^\s*'.*$/gm;
const INCLUDE_DIRECTIVE_RE = /^\s*!(?:include(?:_once|_many)?|includesub)\s+(.+?)\s*$/i;
const LOCAL_THEME_RE = /^\s*!theme\s+([A-Za-z0-9_.-]+)\s+from\s+(.+?)\s*$/i;

function toPosix(relPath: string): string {
  return relPath.split(path.sep).join('/');
}

/**
 * Returns true on OS platforms whose default filesystems are case-insensitive (Windows and macOS).
 */
export function isCaseInsensitivePlatform(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' || platform === 'darwin';
}

/**
 * Verifies canonicalTarget is strictly inside (or equal to) canonicalRoot without drive-casing pitfalls.
 */
export function isPathInsideRoot(canonicalRoot: string, canonicalTarget: string): boolean {
  const rel = path.relative(canonicalRoot, canonicalTarget);
  if (rel === '') {
    return true;
  }
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function stripComments(source: string): string {
  return source.replace(BLOCK_COMMENT_RE, '').replace(LINE_COMMENT_RE, '');
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function extractLocalTargets(source: string): string[] {
  const cleaned = stripComments(source);
  const targets: string[] = [];

  for (const line of cleaned.split(/\r?\n/)) {
    const themeMatch = LOCAL_THEME_RE.exec(line);
    if (themeMatch) {
      const themeName = themeMatch[1];
      const themeDir = unquote(themeMatch[2] ?? '');
      if (
        themeName &&
        themeDir &&
        !/^https?:\/\//i.test(themeDir) &&
        !(themeDir.startsWith('<') && themeDir.endsWith('>')) &&
        !themeDir.startsWith('$')
      ) {
        const cleanDir = themeDir.replace(/[\\/]+$/, '');
        targets.push(`${cleanDir}/puml-theme-${themeName}.puml`);
      }
      continue;
    }

    const incMatch = INCLUDE_DIRECTIVE_RE.exec(line);
    if (!incMatch) {
      continue;
    }

    const rawArg = unquote(incMatch[1] ?? '');
    if (
      !rawArg ||
      /^https?:\/\//i.test(rawArg) ||
      (rawArg.startsWith('<') && rawArg.endsWith('>')) ||
      rawArg.startsWith('$')
    ) {
      continue;
    }

    const filePart = rawArg.replace(/![^/\\]*$/, '').trim();
    if (filePart.length > 0) {
      targets.push(filePart);
    }
  }

  return targets;
}

/**
 * Resolves local `!include*` and `!theme ... from` directives starting from a Markdown file,
 * strictly bounded to `allowedRoot` after symlink canonicalization (`fs.realpathSync`).
 */
export function resolveLocalIncludes(
  diagramSource: string,
  documentFsPath: string,
  allowedRoot: string,
  options: ResolveIncludesOptions = {},
): ResolveIncludesResult {
  const maxDepth = Math.max(1, options.maxDepth ?? DEFAULT_MAX_DEPTH);
  const maxTotalBytes = Math.max(1024, options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES);

  let canonicalRoot: string;
  let canonicalDocDir: string;
  try {
    canonicalRoot = realpathNative(allowedRoot);
    canonicalDocDir = realpathNative(path.dirname(documentFsPath));
  } catch {
    return {
      payload: { rootBase: VIRTUAL_WS_PREFIX, files: {} },
      watchedPaths: [],
    };
  }

  if (!isPathInsideRoot(canonicalRoot, canonicalDocDir)) {
    canonicalRoot = canonicalDocDir;
  }

  const docRelPosix = toPosix(path.relative(canonicalRoot, canonicalDocDir));
  const rootBase =
    docRelPosix === '' ? VIRTUAL_WS_PREFIX : `${VIRTUAL_WS_PREFIX}${docRelPosix}/`;

  const files: Record<string, string> = {};
  const watchedSet = new Set<string>();
  const resolvedCache = new Map<string, string>();
  let totalBytes = 0;

  function visit(
    sourceText: string,
    currentDir: string,
    depth: number,
    ancestors: Set<string>,
  ): void {
    if (depth > maxDepth) {
      return;
    }

    const targets = extractLocalTargets(sourceText);
    for (const relTarget of targets) {
      const candidate = path.resolve(currentDir, relTarget);

      let canonicalTarget: string;
      try {
        canonicalTarget = realpathNative(candidate);
      } catch {
        continue;
      }

      if (!isPathInsideRoot(canonicalRoot, canonicalTarget)) {
        continue;
      }
      if (ancestors.has(canonicalTarget)) {
        continue;
      }

      let content = resolvedCache.get(canonicalTarget);
      if (content === undefined) {
        let stat: fs.Stats;
        try {
          stat = fs.statSync(canonicalTarget);
        } catch {
          continue;
        }
        if (!stat.isFile()) {
          continue;
        }

        let rawContent: string;
        try {
          rawContent = fs.readFileSync(canonicalTarget, 'utf8');
        } catch {
          continue;
        }

        const byteLen = Buffer.byteLength(rawContent, 'utf8');
        if (totalBytes + byteLen > maxTotalBytes) {
          continue;
        }
        totalBytes += byteLen;
        content = rawContent;
        resolvedCache.set(canonicalTarget, content);

        const targetRel = toPosix(path.relative(canonicalRoot, canonicalTarget));
        files[`${VIRTUAL_WS_PREFIX}${targetRel}`] = content;
        watchedSet.add(canonicalTarget);
      }

      const nextAncestors = new Set(ancestors);
      nextAncestors.add(canonicalTarget);
      visit(content, path.dirname(canonicalTarget), depth + 1, nextAncestors);
    }
  }

  visit(diagramSource, canonicalDocDir, 1, new Set<string>());

  return {
    payload: {
      rootBase,
      files,
      ...(isCaseInsensitivePlatform() ? { caseInsensitive: true } : {}),
    },
    watchedPaths: [...watchedSet],
  };
}

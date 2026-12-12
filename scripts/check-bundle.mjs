/**
 * Post-build Strict-CSP & bundle-size verification gate for dist/ artifacts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_PREVIEW_JS_BYTES = 9.5 * 1024 * 1024;
const MAX_EXTENSION_JS_BYTES = 512 * 1024;
const MAX_PREVIEW_CSS_BYTES = 64 * 1024;

const FORBIDDEN_PREVIEW_PATTERNS = [
  {
    name: 'WebAssembly execution API',
    regex: /WebAssembly\s*\.\s*(instantiate|instantiateStreaming|compile|compileStreaming|Module|Instance|validate)\b/,
  },
  {
    name: 'eval() call',
    regex: /\beval\s*\(/,
  },
  {
    name: 'new Function() constructor',
    regex: /\bnew\s+Function\s*\(/,
  },
  {
    name: 'embedded .wasm payload',
    regex: /data:application\/wasm|plantuml\.wasm\b/,
  },
  {
    name: 'external CDN URL',
    regex: /https?:\/\/(unpkg\.com|cdn\.jsdelivr\.net|plantuml\.github\.io)/,
  },
];

const FORBIDDEN_AUTHORED_PREVIEW_PATTERNS = [
  { name: 'innerHTML sink', regex: /\.innerHTML\b/ },
  { name: 'outerHTML sink', regex: /\.outerHTML\b/ },
  { name: 'document.write sink', regex: /\bdocument\.write(?:ln)?\s*\(/ },
  { name: 'insertAdjacentHTML sink', regex: /\.insertAdjacentHTML\s*\(/ },
  { name: 'network call in preview source', regex: /\b(fetch\s*\(|new\s+XMLHttpRequest\b)/ },
  { name: 'dynamic code execution', regex: /\b(eval\s*\(|new\s+Function\s*\()/ },
  { name: 'PLANTUML_STDLIB_BASE CDN assignment', regex: /\bPLANTUML_STDLIB_BASE\b/ },
];

function assertAuthoredPreviewClean(previewSrcDir) {
  if (!fs.existsSync(previewSrcDir)) {
    return;
  }
  for (const entry of fs.readdirSync(previewSrcDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.ts')) {
      continue;
    }
    const filePath = path.join(previewSrcDir, entry.name);
    const content = fs.readFileSync(filePath, 'utf8');
    for (const rule of FORBIDDEN_AUTHORED_PREVIEW_PATTERNS) {
      if (rule.regex.test(content)) {
        throw new Error(
          `Security gate failed in src/preview/${entry.name}: matched forbidden pattern (${rule.name})`,
        );
      }
    }
  }
}

function assertFileWithinLimit(filePath, maxBytes) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing built artifact: ${filePath}`);
  }
  const size = fs.statSync(filePath).size;
  if (size === 0) {
    throw new Error(`Built artifact is empty: ${filePath}`);
  }
  if (size > maxBytes) {
    throw new Error(
      `Bundle size ceiling exceeded for ${path.basename(filePath)}: ${size} bytes > ${maxBytes} bytes`,
    );
  }
  return size;
}

/**
 * Validates all generated bundle files in dist/ against Strict-CSP rules and size ceilings.
 * @param {string} distDir
 */
export function checkBuiltBundles(distDir) {
  const extPath = path.join(distDir, 'extension.js');
  const previewJsPath = path.join(distDir, 'preview.js');
  const previewCssPath = path.join(distDir, 'preview.css');

  const extSize = assertFileWithinLimit(extPath, MAX_EXTENSION_JS_BYTES);
  const previewJsSize = assertFileWithinLimit(previewJsPath, MAX_PREVIEW_JS_BYTES);
  const previewCssSize = assertFileWithinLimit(previewCssPath, MAX_PREVIEW_CSS_BYTES);

  const previewJs = fs.readFileSync(previewJsPath, 'utf8');
  for (const rule of FORBIDDEN_PREVIEW_PATTERNS) {
    if (rule.regex.test(previewJs)) {
      throw new Error(`Strict-CSP gate failed: preview.js matched forbidden pattern (${rule.name})`);
    }
  }

  const repoRoot = path.dirname(distDir);
  assertAuthoredPreviewClean(path.join(repoRoot, 'src', 'preview'));

  return { extSize, previewJsSize, previewCssSize };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const distDir = path.join(repoRoot, 'dist');
  const sizes = checkBuiltBundles(distDir);
  console.log(
    `Bundle CSP & size check passed: extension.js=${(sizes.extSize / 1024).toFixed(1)} KB, preview.js=${(sizes.previewJsSize / 1048576).toFixed(2)} MB, preview.css=${(sizes.previewCssSize / 1024).toFixed(1)} KB`,
  );
}

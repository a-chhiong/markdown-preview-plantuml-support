/**
 * Deterministically translates @plantuml/core's Emscripten Wasm Viz.js bundle
 * into a pure-JS module (viz-global-nowasm.js) using Binaryen's wasm2js + Terser,
 * cached by the input viz-global.js SHA-256 hash.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const EMBEDDED_WASM_PREFIX = 'data:application/octet-stream;base64,';
const EMBEDDED_WASM_RE = /"data:application\/octet-stream;base64,([A-Za-z0-9+/=]+)"/g;

function replaceOnce(text, search, replacement, label) {
  const first = text.indexOf(search);
  if (first < 0) {
    throw new Error(`viz-nowasm build failed: ${label} not found (did Viz.js glue change?)`);
  }
  if (text.indexOf(search, first + 1) >= 0) {
    throw new Error(`viz-nowasm build failed: ${label} matched more than once`);
  }
  return text.slice(0, first) + replacement + text.slice(first + search.length);
}

/**
 * Ensures a cached pure-JS viz-global-nowasm file exists for the installed @plantuml/core.
 * @param {string} repoRoot
 * @returns {string} Absolute path to the cached viz-global-nowasm JS file.
 */
export function ensureVizGlobalNoWasm(repoRoot) {
  const require = createRequire(path.join(repoRoot, 'package.json'));
  const vizInputPath = require.resolve('@plantuml/core/viz-global.js');
  const rawSource = fs.readFileSync(vizInputPath, 'utf8').replace(/\r\n/g, '\n');
  const inputSha = crypto.createHash('sha256').update(rawSource).digest('hex');

  const cacheDir = path.join(repoRoot, '.cache', 'viz-nowasm');
  const outPath = path.join(cacheDir, `viz-global-nowasm.${inputSha.slice(0, 16)}.js`);
  if (fs.existsSync(outPath)) {
    return outPath;
  }

  fs.mkdirSync(cacheDir, { recursive: true });

  const headerMatch = /^\/\*![\s\S]*?\*\//.exec(rawSource);
  if (!headerMatch) {
    throw new Error(`viz-nowasm build failed: missing license banner in ${vizInputPath}`);
  }

  const embeddedMatches = [...rawSource.matchAll(EMBEDDED_WASM_RE)];
  if (embeddedMatches.length !== 1) {
    throw new Error(`viz-nowasm build failed: expected 1 embedded Wasm blob, found ${embeddedMatches.length}`);
  }

  const b64Start = embeddedMatches[0].index + 1 + EMBEDDED_WASM_PREFIX.length;
  const b64End = b64Start + embeddedMatches[0][1].length;
  const wasmBytes = Buffer.from(rawSource.slice(b64Start, b64End), 'base64');
  if (wasmBytes.readUInt32LE(0) !== 0x6d736100) {
    throw new Error('viz-nowasm build failed: embedded payload is not valid WebAssembly');
  }

  const binaryenPkgPath = require.resolve('binaryen/package.json');
  const wasm2jsBin = path.join(path.dirname(binaryenPkgPath), 'bin', 'wasm2js');
  const binaryenVersion = JSON.parse(fs.readFileSync(binaryenPkgPath, 'utf8')).version;

  const tempWasmPath = path.join(cacheDir, `viz.${process.pid}.wasm`);
  let asmJs;
  try {
    fs.writeFileSync(tempWasmPath, wasmBytes);
    asmJs = execFileSync(process.execPath, [wasm2jsBin, tempWasmPath, '-O'], {
      maxBuffer: 1 << 30,
      encoding: 'utf8',
    });
  } finally {
    fs.rmSync(tempWasmPath, { force: true });
  }

  asmJs = replaceOnce(asmJs, "import * as a from 'a';\n", '', 'wasm2js import');
  const tailIndex = asmJs.indexOf('\nvar retasmFunc = asmFunc(');
  if (tailIndex < 0) {
    throw new Error('viz-nowasm build failed: unexpected wasm2js tail');
  }
  asmJs = asmJs.slice(0, tailIndex);

  if (/\beval\s*\(|new\s+Function|\bFunction\s*\(/.test(asmJs)) {
    throw new Error('viz-nowasm build failed: wasm2js output contains eval or Function');
  }
  if (/\bWebAssembly\b/.test(asmJs)) {
    throw new Error('viz-nowasm build failed: wasm2js output references WebAssembly');
  }

  const asmFactory =
    `var __plantumlVizAsm=function(imports){var a=imports.a;\n${asmJs}\nreturn asmFunc(imports);};`;

  let rewritten = rawSource.slice(headerMatch[0].length, b64Start) + rawSource.slice(b64End);
  rewritten = replaceOnce(
    rewritten,
    '(this,function(A){"use strict";',
    `(this,function(A){"use strict";${asmFactory}`,
    'UMD factory wrapper',
  );
  rewritten = replaceOnce(
    rewritten,
    'WebAssembly.instantiate(A,I)',
    'Promise.resolve({instance:{exports:__plantumlVizAsm(I)}})',
    'WebAssembly.instantiate call',
  );
  rewritten = replaceOnce(
    rewritten,
    'new WebAssembly.RuntimeError(A)',
    'new("undefined"!=typeof WebAssembly?WebAssembly.RuntimeError:Error)(A)',
    'WebAssembly.RuntimeError fallback',
  );

  if (/WebAssembly\s*\.\s*(instantiate|instantiateStreaming|compile|compileStreaming|Module|Instance|validate)\b/.test(rewritten)) {
    throw new Error('viz-nowasm build failed: WebAssembly execution API still present');
  }

  const terser = require('terser');
  const terserVersion = JSON.parse(fs.readFileSync(require.resolve('terser/package.json'), 'utf8')).version;
  const minified = terser.minify_sync(rewritten, {
    compress: false,
    mangle: true,
    format: { comments: false },
  });
  if (!minified || !minified.code) {
    throw new Error('viz-nowasm build failed: terser.minify_sync returned empty output');
  }

  const banner = headerMatch[0].replace(
    /\*\/$/,
    `\nviz-global-nowasm.js: Wasm-free Graphviz bundle generated with binaryen ${binaryenVersion} + terser ${terserVersion}\nfrom viz-global.js sha256 ${inputSha}\n*/`,
  );
  const finalSource = `${banner}\n${minified.code.replace(/^\n+/, '')}\n`;

  const tempOutPath = `${outPath}.${process.pid}.tmp`;
  fs.writeFileSync(tempOutPath, finalSource, 'utf8');
  fs.renameSync(tempOutPath, outPath);
  return outPath;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const outPath = ensureVizGlobalNoWasm(repoRoot);
  const sizeMb = (fs.statSync(outPath).size / 1048576).toFixed(2);
  console.log(`viz-global-nowasm ready: ${path.relative(repoRoot, outPath)} (${sizeMb} MB)`);
}

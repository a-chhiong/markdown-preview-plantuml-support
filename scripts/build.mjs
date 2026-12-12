/**
 * esbuild build orchestrator for the VS Code extension host and preview webview bundle.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { ensureVizGlobalNoWasm } from './build-viz-nowasm.mjs';
import { checkBuiltBundles } from './check-bundle.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const distDir = path.join(repoRoot, 'dist');
const isWatch = process.argv.includes('--watch');

function copyPreviewCss() {
  const srcCss = path.join(repoRoot, 'src', 'preview', 'preview.css');
  const destCss = path.join(distDir, 'preview.css');
  fs.mkdirSync(distDir, { recursive: true });
  fs.copyFileSync(srcCss, destCss);
}

/**
 * Resolves the generated pure-JS Viz bundle and stubs dead Node builtin branches in Emscripten glue.
 * @param {string} vizNowasmPath
 */
function createPreviewPlugin(vizNowasmPath) {
  return {
    name: 'preview-nowasm-and-browser-stubs',
    setup(build) {
      build.onResolve({ filter: /^@internal\/viz-global-nowasm$/ }, () => ({
        path: vizNowasmPath,
      }));
      build.onResolve({ filter: /^(url|fs|path|module|crypto)$/ }, (args) => ({
        path: args.path,
        namespace: 'browser-node-stub',
      }));
      build.onLoad({ filter: /.*/, namespace: 'browser-node-stub' }, () => ({
        contents: 'module.exports = {};',
        loader: 'js',
      }));
    },
  };
}

async function run() {
  const vizNowasmPath = ensureVizGlobalNoWasm(repoRoot);
  fs.mkdirSync(distDir, { recursive: true });
  copyPreviewCss();

  const hostOptions = {
    entryPoints: [path.join(repoRoot, 'src', 'extension.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    external: ['vscode'],
    minify: !isWatch,
    sourcemap: isWatch,
    outfile: path.join(distDir, 'extension.js'),
  };

  const previewOptions = {
    entryPoints: [path.join(repoRoot, 'src', 'preview', 'index.ts')],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    // Preserve TeaVM & wasm2js identifiers/structure while keeping single-line compactness.
    minifyWhitespace: true,
    sourcemap: false,
    plugins: [createPreviewPlugin(vizNowasmPath)],
    outfile: path.join(distDir, 'preview.js'),
  };

  if (isWatch) {
    const [hostCtx, previewCtx] = await Promise.all([
      esbuild.context(hostOptions),
      esbuild.context(previewOptions),
    ]);
    await Promise.all([hostCtx.watch(), previewCtx.watch()]);
    const cssPath = path.join(repoRoot, 'src', 'preview', 'preview.css');
    fs.watch(cssPath, () => {
      try {
        copyPreviewCss();
      } catch (err) {
        console.error('Failed to copy preview.css:', err);
      }
    });
    console.log('Watching extension host, preview bundle, and preview.css...');
    return;
  }

  await Promise.all([esbuild.build(hostOptions), esbuild.build(previewOptions)]);
  const sizes = checkBuiltBundles(distDir);
  console.log(
    `Build succeeded: extension.js=${(sizes.extSize / 1024).toFixed(1)} KB, preview.js=${(sizes.previewJsSize / 1048576).toFixed(2)} MB, preview.css=${(sizes.previewCssSize / 1024).toFixed(1)} KB`,
  );
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

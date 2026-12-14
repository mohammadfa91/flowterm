import * as fs from 'node:fs';
import * as path from 'node:path';
import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const desktopUiOnly = process.argv.includes('--desktop-ui');

/** @type {import('esbuild').BuildOptions} */
const extensionConfig = {
  entryPoints: ['src/extension/extension.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: 'dist/extension.js',
  sourcemap: true,
  external: ['vscode', '@lydell/node-pty'],
  logLevel: 'info',
};

/** @type {import('esbuild').BuildOptions} */
const ptyHostConfig = {
  entryPoints: ['src/extension/ptyHost.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  outfile: 'dist/ptyHost.cjs',
  sourcemap: true,
  external: ['@lydell/node-pty'],
  logLevel: 'info',
};

function createWebviewConfig(outfile) {
  return {
    entryPoints: ['src/webview/index.tsx'],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    outfile,
    sourcemap: !desktopUiOnly,
    loader: {
      '.woff2': 'file',
      '.woff': 'file',
      '.ttf': 'file',
    },
    assetNames: 'fonts/[name]-[hash]',
    logLevel: 'info',
  };
}

function copyDesktopHtml() {
  fs.mkdirSync('dist-desktop', { recursive: true });
  fs.copyFileSync(
    path.join('src', 'desktop', 'index.html'),
    path.join('dist-desktop', 'index.html')
  );
}

async function main() {
  if (desktopUiOnly) {
    await esbuild.build(createWebviewConfig('dist-desktop/webview.js'));
    copyDesktopHtml();
    return;
  }

  const webviewConfig = createWebviewConfig('dist/webview.js');

  if (watch) {
    const ctx1 = await esbuild.context(extensionConfig);
    const ctx2 = await esbuild.context(ptyHostConfig);
    const ctx3 = await esbuild.context(webviewConfig);
    await Promise.all([ctx1.watch(), ctx2.watch(), ctx3.watch()]);
    console.log('Watching extension, ptyHost, and webview...');
  } else {
    await Promise.all([
      esbuild.build(extensionConfig),
      esbuild.build(ptyHostConfig),
      esbuild.build(webviewConfig),
    ]);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

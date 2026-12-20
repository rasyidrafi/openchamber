import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cacheEnabled, hashInputs, restoreCache, writeCache } from './build-cache.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const webRoot = path.join(repoRoot, 'packages/web');
const uiRoot = path.join(repoRoot, 'packages/ui');
const distDir = path.join(webRoot, 'dist');

const UI_FINGERPRINT_FILES = [
  'index.html',
  'mobile.html',
  'mini-chat.html',
  'vite.config.ts',
  'vite.diag.config.ts',
  'vite-react-babel-cache.ts',
  'vite-locale-slices.ts',
  'vite-one-byte-chunks.ts',
  'vite-preload-app-graph.ts',
  'vite-share-document.ts',
  'package.json',
  'server/lib/openchamber-account/endpoint.ts',
];

export function uiFingerprint() {
  const env = {
    NODE_ENV: process.env.NODE_ENV ?? '',
    BABEL_ENV: process.env.BABEL_ENV ?? '',
    VITE_ENABLE_REACT_SCAN: process.env.VITE_ENABLE_REACT_SCAN ?? '',
    OPENCHAMBER_DISABLE_PWA_DEV: process.env.OPENCHAMBER_DISABLE_PWA_DEV ?? '',
    OPENCHAMBER_ACCOUNT_API_URL: process.env.OPENCHAMBER_ACCOUNT_API_URL ?? '',
    OPENCHAMBER_ACCOUNT_RELAY_URL: process.env.OPENCHAMBER_ACCOUNT_RELAY_URL ?? '',
  };
  return hashInputs([
    { tree: path.join(uiRoot, 'src') },
    { tree: path.join(webRoot, 'src') },
    { tree: path.join(webRoot, 'public') },
    { tree: path.join(repoRoot, 'packages/sdk/src') },
    { tree: path.join(repoRoot, 'packages/account-core/dist') },
    { tree: path.join(uiRoot, 'node_modules/streamdown/dist') },
    { tree: path.join(uiRoot, 'node_modules/@streamdown/math/dist') },
    { tree: path.join(uiRoot, 'node_modules/@streamdown/cjk/dist') },
    ...UI_FINGERPRINT_FILES.map((file) => ({ file: path.join(webRoot, file) })),
    { file: path.join(repoRoot, 'postcss.config.js') },
    { file: path.join(repoRoot, 'package.json') },
    { file: path.join(webRoot, 'package.json') },
    { file: path.join(uiRoot, 'package.json') },
    { file: path.join(repoRoot, 'bun.lock') },
    { json: env },
    `node:${process.version}`,
    'mode:production',
    'command:build',
  ]);
}

export function tryRestoreUiCache() {
  if (!cacheEnabled()) return false;
  try {
    return restoreCache('ui', uiFingerprint(), distDir);
  } catch {
    return false;
  }
}

export function storeUiCache() {
  if (!cacheEnabled()) return false;
  try {
    if (!fs.existsSync(path.join(distDir, 'index.html'))) return false;
    return writeCache('ui', uiFingerprint(), distDir);
  } catch {
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const command = process.argv[2];
  if (command === 'restore') {
    const restored = tryRestoreUiCache();
    console.log(restored ? 'ui restored from cache' : 'ui cache miss');
    process.exit(restored ? 0 : 1);
  } else if (command === 'store') {
    console.log(storeUiCache() ? 'ui stored in cache' : 'ui store skipped');
  } else {
    console.error('Usage: node scripts/build-ui-cache.mjs <restore|store>');
    process.exit(2);
  }
}

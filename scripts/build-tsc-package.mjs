import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cacheEnabled, hashInputs, restoreCache, writeCache } from './build-cache.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

export async function buildTscPackage(packageDir, { stage, config, outDir }) {
  const packageRoot = path.resolve(repoRoot, packageDir);
  const output = path.join(packageRoot, outDir);
  const fingerprint = cacheEnabled() ? hashInputs([
    { tree: path.join(packageRoot, 'src') },
    { file: path.join(packageRoot, config) },
    { file: path.join(packageRoot, 'tsconfig.json') },
    { file: path.join(packageRoot, 'package.json') },
    { file: path.join(repoRoot, 'package.json') },
    { file: path.join(repoRoot, 'bun.lock') },
    `typescript:${JSON.parse(await fs.readFile(path.join(repoRoot, 'node_modules/typescript/package.json'), 'utf8')).version}`,
    `node:${process.version}`,
    `bun:${process.versions.bun ?? 'node'}`,
  ]) : null;
  if (fingerprint && restoreCache(stage, fingerprint, output)) {
    console.log(`[${stage}] restored from cache`);
    return;
  }
  const tsc = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', 'typescript', 'bin', 'tsc');
  const result = spawnSync(process.execPath, [tsc, '-p', path.join(packageRoot, config)], { cwd: packageRoot, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${stage} compilation failed with exit code ${result.status}`);
  if (fingerprint) writeCache(stage, fingerprint, output);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const target = process.argv[2];
  if (target === 'sdk') {
    await buildTscPackage('packages/sdk', { stage: 'sdk', config: 'tsconfig.build.json', outDir: 'dist' });
  } else if (target === 'account-core') {
    await buildTscPackage('packages/account-core', { stage: 'account-core', config: 'tsconfig.build.json', outDir: 'dist' });
  } else {
    console.error('Usage: node scripts/build-tsc-package.mjs <sdk|account-core>');
    process.exit(2);
  }
}

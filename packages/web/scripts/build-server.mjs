import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertServerProgramBoundary } from './server-program-boundary.mjs';
import { cacheEnabled, hashInputs, restoreCache, writeCache } from '../../../scripts/build-cache.mjs';
import { hasWideCharacters, shiftSourceMapColumns, toOneByteSource } from './one-byte-source.mjs';

const webRoot = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const compiler = path.join(path.dirname(require.resolve('typescript/package.json')), 'bin', 'tsc');

const isTestFile = (name) => /\.(?:test|spec|test-support|fixture)\./.test(name);
const assetExtensions = new Set(['.json', '.txt', '.cjs']);

export async function buildServer(outputDirectory = path.join(webRoot, 'build')) {
  assertServerProgramBoundary();
  const accountsRoot = path.join(webRoot, '..', 'account-core');
  const fingerprint = cacheEnabled() ? hashInputs([
    { tree: path.join(webRoot, 'server') },
    { tree: path.join(webRoot, 'bin') },
    { file: path.join(webRoot, 'tsconfig.server.json') },
    { file: path.join(webRoot, 'tsconfig.json') },
    { file: path.join(webRoot, 'package.json') },
    { file: path.join(webRoot, 'scripts', 'build-server.mjs') },
    { file: path.join(webRoot, 'scripts', 'server-program-boundary.mjs') },
    { file: path.join(webRoot, 'scripts', 'one-byte-source.mjs') },
    { tree: path.join(accountsRoot, 'src') },
    { file: path.join(accountsRoot, 'tsconfig.build.json') },
    { file: path.join(accountsRoot, 'tsconfig.json') },
    `typescript:${JSON.parse(await fs.readFile(path.join(path.dirname(compiler), '..', 'package.json'), 'utf8')).version}`,
    `bun:${process.versions.bun ?? 'node'}`,
    `node:${process.version}`,
  ]) : null;
  if (fingerprint) {
    const preserved = path.join(outputDirectory, 'opencode-server');
    const aside = path.join(path.dirname(outputDirectory), `.opencode-server.aside-${process.pid}-${Date.now()}`);
    const hadPreserved = await fs.stat(preserved).then(() => true, () => false);
    if (hadPreserved) await fs.rename(preserved, aside);
    const restored = restoreCache('server', fingerprint, outputDirectory);
    if (restored) {
      await fs.chmod(path.join(outputDirectory, 'bin', 'cli.js'), 0o755).catch(() => {});
      if (hadPreserved) {
        await fs.rm(preserved, { recursive: true, force: true });
        await fs.rename(aside, preserved).catch(() => {});
      }
      console.log(`Server build restored from cache: ${outputDirectory}`);
      return;
    }
    if (hadPreserved) {
      await fs.rm(preserved, { recursive: true, force: true }).catch(() => {});
      await fs.rename(aside, preserved).catch(() => {});
    }
  }
  await fs.rm(outputDirectory, { recursive: true, force: true });
  const result = spawnSync(process.execPath, [
    compiler, '--project', path.join(webRoot, 'tsconfig.server.json'), '--outDir', outputDirectory,
  ], { cwd: webRoot, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Server compilation failed with exit code ${result.status}`);

  const copyAssets = async (relative) => {
    for (const entry of await fs.readdir(path.join(webRoot, relative), { withFileTypes: true })) {
      if (isTestFile(entry.name) || entry.name === 'test-support') continue;
      const child = path.join(relative, entry.name);
      if (entry.isDirectory()) {
        if (child === path.join('server', 'built-in-extensions')) {
          await fs.cp(path.join(webRoot, child), path.join(outputDirectory, child), { recursive: true });
        } else {
          await copyAssets(child);
        }
      } else {
        const declarationOnly = entry.name.endsWith('.d.ts') && await fs.stat(
          path.join(webRoot, relative, entry.name.replace(/\.d\.ts$/, '.js')),
        ).then(() => false, (error) => {
          if (error.code === 'ENOENT') return true;
          throw error;
        });
        if (!declarationOnly && !assetExtensions.has(path.extname(entry.name))) continue;
        await fs.mkdir(path.dirname(path.join(outputDirectory, child)), { recursive: true });
        await fs.copyFile(path.join(webRoot, child), path.join(outputDirectory, child));
      }
    }
  };
  await copyAssets('server');
  await copyAssets('bin');
  await vendorAccountCore(outputDirectory);
  await fs.chmod(path.join(outputDirectory, 'bin', 'cli.js'), 0o755);
  await rewriteOneByte(path.join(outputDirectory, 'server'));
  if (fingerprint) writeCache('server', fingerprint, outputDirectory);
  console.log(`Server build ready: ${outputDirectory}`);
}

export const ACCOUNT_CORE = '@openchamber/account-core';
const ACCOUNT_CORE_VENDOR = path.join('server', 'vendor', 'account-core');

async function vendorAccountCore(outputDirectory) {
  const coreRoot = path.join(webRoot, '..', 'account-core');
  const built = spawnSync(process.execPath, [compiler, '--project', path.join(coreRoot, 'tsconfig.build.json')], { cwd: coreRoot, stdio: 'inherit' });
  if (built.error) throw built.error;
  if (built.status !== 0) throw new Error(`account-core compilation failed with exit code ${built.status}`);
  const vendorDir = path.join(outputDirectory, ACCOUNT_CORE_VENDOR);
  await fs.rm(vendorDir, { recursive: true, force: true });
  await fs.cp(path.join(coreRoot, 'dist'), vendorDir, { recursive: true });
  const specifier = new RegExp(`(['"])${ACCOUNT_CORE.replace('/', '\\/')}\\1`, 'g');
  for (const relative of await fs.readdir(outputDirectory, { recursive: true })) {
    if (!/\.(?:js|d\.ts)$/.test(relative) || relative.startsWith(ACCOUNT_CORE_VENDOR)) continue;
    const file = path.join(outputDirectory, relative);
    const source = await fs.readFile(file, 'utf8');
    if (!source.includes(ACCOUNT_CORE)) continue;
    let target = path.relative(path.dirname(file), path.join(vendorDir, 'index.js')).split(path.sep).join('/');
    if (!target.startsWith('.')) target = `./${target}`;
    await fs.writeFile(file, source.replace(specifier, (_match, quote) => `${quote}${target}${quote}`));
  }
}

async function rewriteOneByte(root) {
  if (!process.versions.bun) return;
  const transpiler = new Bun.Transpiler({ loader: 'js' });
  const walk = async (directory) => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'built-in-extensions') await walk(file);
        continue;
      }
      if (!/\.(?:m|c)?js$/.test(entry.name)) continue;
      const code = await fs.readFile(file, 'utf8');
      if (!hasWideCharacters(code)) continue;
      const result = toOneByteSource(code, transpiler);
      if (!result) continue;
      const mapText = await fs.readFile(`${file}.map`, 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (mapText !== null) {
        const map = JSON.parse(mapText);
        map.mappings = shiftSourceMapColumns(map.mappings, code, result.edits);
        await fs.writeFile(`${file}.map`, JSON.stringify(map));
      }
      await fs.writeFile(file, result.code);
    }
  };
  await walk(root);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await buildServer();
}

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BUILD_CACHE_SCHEMA = 1;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

export function buildCacheRoot() {
  return process.env.OPENCHAMBER_BUILD_CACHE_DIR
    || path.join(os.homedir(), '.cache', 'openchamber', 'build');
}

export function hashFile(file) {
  try {
    return sha256(readFileSync(file));
  } catch {
    return null;
  }
}

export function hashTree(root, { exclude = () => false } = {}) {
  const found = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!exclude(full, entry.name)) walk(full);
      } else if (entry.isFile()) {
        found.push({ rel: path.relative(root, full).split(path.sep).join('/'), full });
      }
    }
  };
  walk(root);
  found.sort((a, b) => a.rel.localeCompare(b.rel));
  const hash = createHash('sha256');
  for (const { rel, full } of found) {
    const digest = hashFile(full);
    if (digest === null) return null;
    hash.update(rel).update('\0').update(digest).update('\n');
  }
  return { digest: hash.digest('hex'), files: found.map((entry) => entry.rel) };
}

export function hashInputs(inputs) {
  const hash = createHash('sha256');
  hash.update(`schema:${BUILD_CACHE_SCHEMA}\n`);
  hash.update(`platform:${process.platform}:${process.arch}\n`);
  for (const input of inputs) {
    if (!input || Array.isArray(input)) continue;
    if (Object.prototype.toString.call(input) === '[object String]') {
      hash.update(`value:${input}\n`);
      continue;
    }
    if ('file' in input) {
      const digest = hashFile(input.file);
      hash.update(`file:${input.file}:${digest ?? 'missing'}\n`);
      continue;
    }
    if ('tree' in input) {
      const result = hashTree(input.tree, input);
      hash.update(`tree:${input.tree}:${result ? result.digest : 'missing'}\n`);
      continue;
    }
    if ('json' in input) {
      hash.update(`json:${JSON.stringify(input.json)}\n`);
    }
  }
  return hash.digest('hex');
}

const cacheEntry = (stage, key) => path.join(buildCacheRoot(), stage, key);

export function readCache(stage, key) {
  const entry = cacheEntry(stage, key);
  try {
    const manifest = JSON.parse(readFileSync(path.join(entry, 'manifest.json'), 'utf8'));
    if (manifest.schema !== BUILD_CACHE_SCHEMA || manifest.stage !== stage || manifest.key !== key) return null;
    if (!Array.isArray(manifest.files)) return null;
    for (const file of manifest.files) {
      if (!file || Object.prototype.toString.call(file) !== '[object String]' || String(file).includes('..') || path.isAbsolute(String(file))) return null;
      const target = path.join(entry, 'payload', file);
      if (!existsSync(target)) return null;
    }
    return { entry, manifest };
  } catch {
    return null;
  }
}

export function writeCache(stage, key, sourceDir) {
  try {
    const stageRoot = path.join(buildCacheRoot(), stage);
    mkdirSync(stageRoot, { recursive: true });
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) files.push(path.relative(sourceDir, full).split(path.sep).join('/'));
      }
    };
    walk(sourceDir);
    files.sort();
    const staging = path.join(stageRoot, `.staging-${process.pid}-${Date.now()}`);
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(path.join(staging, 'payload'), { recursive: true });
    fs.cpSync(sourceDir, path.join(staging, 'payload'), { recursive: true });
    const modes = {};
    for (const file of files) modes[file] = statSync(path.join(staging, 'payload', file)).mode & 0o777;
    fs.writeFileSync(path.join(staging, 'manifest.json'), `${JSON.stringify({ schema: BUILD_CACHE_SCHEMA, stage, key, files, modes }, null, 2)}\n`);
    const destination = cacheEntry(stage, key);
    if (!existsSync(destination)) {
      try {
        renameSync(staging, destination);
      } catch {
        rmSync(staging, { recursive: true, force: true });
      }
    } else {
      rmSync(staging, { recursive: true, force: true });
    }
    return true;
  } catch {
    return false;
  }
}

export function restoreCache(stage, key, destinationDir) {
  const hit = readCache(stage, key);
  if (!hit) return false;
  try {
    const payload = path.join(hit.entry, 'payload');
    const staging = `${destinationDir}.cache-restore-${process.pid}-${Date.now()}`;
    rmSync(staging, { recursive: true, force: true });
    fs.cpSync(payload, staging, { recursive: true });
    for (const [file, mode] of Object.entries(hit.manifest.modes ?? {})) {
      try {
        fs.chmodSync(path.join(staging, file), mode);
      } catch {}
    }
    const aside = `${destinationDir}.cache-old-${process.pid}-${Date.now()}`;
    let hadOld = false;
    try { renameSync(destinationDir, aside); hadOld = true; } catch {}
    try {
      renameSync(staging, destinationDir);
    } catch {
      if (hadOld) renameSync(aside, destinationDir).catch?.(() => {});
      throw new Error('cache restore rename failed');
    }
    if (hadOld) rmSync(aside, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

export function cacheEnabled() {
  return process.env.OPENCHAMBER_NO_BUILD_CACHE !== '1';
}

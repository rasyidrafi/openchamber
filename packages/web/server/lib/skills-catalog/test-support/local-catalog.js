import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { vi } from 'vitest';

export function publishLocalCatalog(root, files) {
  const work = path.join(root, 'catalog-work');
  const bare = path.join(root, 'catalog.git');
  const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  fs.mkdirSync(work);
  git('init', '-q', '-b', 'main');
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(work, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  git('add', '--', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Catalog fixture');
  const commit = git('rev-parse', 'HEAD');
  git('clone', '-q', '--bare', work, bare);
  git('-C', bare, 'config', 'uploadpack.allowFilter', 'true');

  const source = 'https://example.invalid/fixture/catalog.git';
  vi.stubEnv('GIT_CONFIG_COUNT', '1');
  vi.stubEnv('GIT_CONFIG_KEY_0', `url.${pathToFileURL(bare).href}.insteadOf`);
  vi.stubEnv('GIT_CONFIG_VALUE_0', source);
  vi.stubEnv('GIT_ALLOW_PROTOCOL', 'file');
  return { source, commit };
}

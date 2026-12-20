import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { scanSkillsRepository } from './scan.js';
import { publishLocalCatalog } from './test-support/local-catalog.js';

it('does not report a failed fallback tree listing as an empty catalog', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-catalog-tree-failure-'));
  try {
    const { source } = publishLocalCatalog(root, { 'bundle/example/SKILL.md': '---\nname: example\ndescription: Fixture\n---\nBody\n' });
    const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh
if [ "$1" = "-C" ]; then
  case "$3" in
    sparse-checkout|ls-tree) printf '%s\\n' 'Fixture listing failed' >&2; exit 1 ;;
  esac
fi
exec "$OC_CATALOG_TEST_GIT" "$@"
`, { mode: 0o755 });
    vi.stubEnv('OC_CATALOG_TEST_GIT', realGit);
    vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`);

    expect(await scanSkillsRepository({ source })).toEqual({
      ok: false, error: { kind: 'networkError', message: 'Could not list the catalog tree' },
    });
  } finally {
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { markSkillInstallation } from '../skills-catalog/installed-skill-files.js';
import { catalogInstallation, checkedInstallationId } from './catalog-installation.js';
import { parseSkillRepoSource } from '../skills-catalog/source.js';

it('only offers the matching catalog copy and refuses ambiguous or replaced installations', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-skill-copies-'));
  try {
    const repo = parseSkillRepoSource('Example/Docs#stable');
    const entries = ['opencode', 'agents'].map((source) => {
      const folder = path.join(directory, `.${source}`, 'skills', 'docs');
      fs.mkdirSync(folder, { recursive: true });
      const { installationId } = markSkillInstallation(folder);
      return { skillName: 'docs', skillDir: 'docs', sourceId: source, sourceRef: 'git@github.com:example/docs.git#stable', scope: 'project', source, directory, installationId };
    });
    for (const entry of entries) {
      expect(catalogInstallation(entries, 'docs', entry.sourceId, 'docs', directory, true, repo)).toEqual({
        isInstalled: true, scope: 'project', source: entry.source, installationId: entry.installationId,
      });
    }
    const ambiguous = entries.map((entry) => ({ ...entry, sourceId: 'shared' }));
    expect(catalogInstallation(ambiguous, 'docs', 'shared', 'docs', directory, true, repo)).toEqual({ isInstalled: true });
    for (const other of ['new/docs#stable', 'example/docs#Stable', 'https://example.invalid/example/docs#stable']) {
      expect(catalogInstallation(entries, 'docs', 'agents', 'docs', directory, true, parseSkillRepoSource(other))).toEqual({ isInstalled: false });
    }
    expect(() => checkedInstallationId(path.join(directory, '.agents', 'skills', 'docs'), entries[0].installationId)).toThrow('changed');
    fs.writeFileSync(path.join(directory, '.agents', 'skills', 'docs', '.openchamber-installed'), 'x'.repeat(80));
    expect(catalogInstallation(entries, 'docs', 'agents', 'docs', directory, true, repo)).toEqual({ isInstalled: true });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

it('resolves matching user and project receipts independently for scoped reads', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-skill-scopes-'));
  const homedir = vi.spyOn(os, 'homedir').mockReturnValue(home);
  const directory = path.join(home, 'checkout');
  try {
    const sourceRef = 'example/docs#stable';
    const repo = parseSkillRepoSource(sourceRef);
    const entries = ['user', 'project'].map((scope) => {
      const folder = path.join(scope === 'user' ? home : directory, '.agents', 'skills', 'docs');
      fs.mkdirSync(folder, { recursive: true });
      const { installationId } = markSkillInstallation(folder);
      return { scope, source: 'agents', sourceRef, sourceId: 'docs', skillDir: 'docs', directory: scope === 'project' ? directory : null, installationId };
    });
    expect(catalogInstallation(entries, 'docs', 'docs', 'docs', directory, true, repo)).toEqual({ isInstalled: true });
    for (const { scope, source, installationId } of entries) {
      expect(catalogInstallation(entries, 'docs', 'docs', 'docs', directory, true, repo, scope))
        .toEqual({ isInstalled: true, scope, source, installationId });
    }
  } finally {
    homedir.mockRestore();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

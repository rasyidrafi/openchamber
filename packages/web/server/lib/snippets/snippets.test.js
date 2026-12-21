import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  createSnippet,
  createGlobalSnippetFiles,
  deleteSnippet,
  editCanonicalSnippetBody,
  expandSnippets,
  getSnippet,
  listSnippets,
  previewSnippet,
  updateSnippet,
} from './snippets.js';

let projectDir;

function writeSnippet(relativePath, content) {
  const filePath = path.join(projectDir, relativePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

describe('snippets', () => {
  beforeEach(() => {
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openchamber-snippets-'));
  });

  afterEach(() => {
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  test('imports exact markup and preserves both copies when a filename is ambiguous', () => {
    const store = createGlobalSnippetFiles(projectDir);
    const target = path.join(projectDir, 'snippet', 'fixture.md');
    const markup = Buffer.from('---\r\naliases: [x]\r\n---\r\n\r\nBody\r\n');
    expect(store.importFile('fixture.md', () => markup)).toBe('written');
    expect(fs.readFileSync(target)).toEqual(markup);
    writeSnippet('snippets/FIXTURE.md', 'legacy');
    expect(store.importFile('fixture.md', () => null)).toBe('duplicate');
    expect(fs.readFileSync(target)).toEqual(markup);
    expect(fs.readFileSync(path.join(projectDir, 'snippets', 'FIXTURE.md'), 'utf8')).toBe('legacy');
  });

  test('updates only the canonical body, preserving exact frontmatter and rejecting stale edits', () => {
    const prefix = '---\r\ncustom: keep # comment\r\naliases: [other]\r\n---\r\n';
    const target = '.opencode/snippet/fixture.md';
    writeSnippet(target, prefix + 'old');
    const destination = { scope: 'project', directory: projectDir };
    expect(editCanonicalSnippetBody('other', destination)).toEqual({ status: 'missing' });
    const baseline = editCanonicalSnippetBody('fixture', destination);
    expect(baseline).toMatchObject({ status: 'ok', content: 'old' });
    writeSnippet(target, prefix + 'intervening');
    const edit = (expectedRevision) => editCanonicalSnippetBody('fixture', destination, { expectedRevision, content: 'new body' });
    expect(edit(baseline.revision)).toEqual({ status: 'changed' });
    expect(edit(editCanonicalSnippetBody('fixture', destination).revision)).toMatchObject({ status: 'ok', content: 'new body' });
    expect(fs.readFileSync(path.join(projectDir, target), 'utf8')).toBe(prefix + 'new body');
  });

  test('patches only requested fields and rejects stale metadata writes', () => {
    const target = '.opencode/snippet/fixture.md';
    const body = '\nBody with trailing whitespace  \r\n';
    writeSnippet(target, '---\ncustom: keep # comment\ndescription: Old\naliases: [Common, Keep]\n---\n' + body);
    const destination = { scope: 'project', directory: projectDir };
    const baseline = editCanonicalSnippetBody('fixture', destination);
    const changed = editCanonicalSnippetBody('fixture', destination, {
      expectedRevision: baseline.revision, aliases: { add: ['keep', 'New', 'new'], remove: ['COMMON'] },
    });
    expect(changed).toMatchObject({ status: 'ok', description: 'Old', aliases: ['Keep', 'New'] });
    const fullPath = path.join(projectDir, target);
    const saved = fs.readFileSync(fullPath, 'utf8');
    expect(saved).toContain('custom: keep # comment');
    expect(saved.endsWith(body)).toBe(true);
    expect(editCanonicalSnippetBody('fixture', destination, { expectedRevision: baseline.revision, description: '' })).toEqual({ status: 'changed' });
    expect(fs.readFileSync(fullPath, 'utf8')).toBe(saved);
    const cleared = editCanonicalSnippetBody('fixture', destination, { expectedRevision: changed.revision, description: '', content: '' });
    expect(cleared).toMatchObject({ status: 'ok', description: '', content: '', aliases: ['Keep', 'New'] });
  });

  test('checks revisions even when an explicit alias intent matched the baseline', () => {
    const prefix = '---\r\nalias: Team # keep formatting\r\n---\r\n';
    const target = '.opencode/snippet/fixture.md';
    const raw = prefix + '\r\nBody  \r\n';
    const fullPath = path.join(projectDir, target);
    writeSnippet(target, raw);
    const destination = { scope: 'project', directory: projectDir };
    const baseline = editCanonicalSnippetBody('fixture', destination);
    const edit = { expectedRevision: baseline.revision, content: 'Body', aliases: { add: ['team'], remove: [] } };
    expect(editCanonicalSnippetBody('fixture', destination, edit, true)).toMatchObject({ status: 'ok', revision: baseline.revision });
    expect(fs.readFileSync(fullPath, 'utf8')).toBe(raw);
    writeSnippet(target, '---\naliases: [Other]\n---\nBody');
    expect(editCanonicalSnippetBody('fixture', destination, edit, true)).toEqual({ status: 'changed' });
    const latest = editCanonicalSnippetBody('fixture', destination);
    expect(editCanonicalSnippetBody('fixture', destination, { ...edit, expectedRevision: latest.revision }, true)).toMatchObject({ status: 'ok', aliases: ['Other', 'team'] });
  });

  test('preserves non-mapping frontmatter and blocks metadata changes', () => {
    const prefix = '---\n- legacy\n---\n';
    const target = '.opencode/snippet/fixture.md';
    writeSnippet(target, prefix + 'Old');
    const destination = { scope: 'project', directory: projectDir };
    const baseline = editCanonicalSnippetBody('fixture', destination);
    expect(baseline.metadataWritable).toBe(false);
    expect(editCanonicalSnippetBody('fixture', destination, { expectedRevision: baseline.revision, description: 'New' })).toEqual({ status: 'invalid' });
    expect(editCanonicalSnippetBody('fixture', destination, { expectedRevision: baseline.revision, content: 'New' })).toMatchObject({ status: 'ok', content: 'New' });
    expect(fs.readFileSync(path.join(projectDir, target), 'utf8')).toBe(prefix + 'New');
  });

  test('loads project snippets with aliases and description', () => {
    writeSnippet('.opencode/snippet/review.md', '---\naliases: [rev]\ndescription: Review helper\n---\nReview carefully.');

    expect(listSnippets(projectDir)).toContainEqual(
      expect.objectContaining({ name: 'review', aliases: ['rev'], description: 'Review helper', source: 'project' }),
    );
    expect(getSnippet('rev', projectDir)).toEqual(expect.objectContaining({ name: 'review' }));
  });

  test('snippet directory wins over snippets directory', () => {
    writeSnippet('.opencode/snippets/same.md', 'Old');
    writeSnippet('.opencode/snippet/same.md', 'New');

    expect(getSnippet('same', projectDir)?.content).toBe('New');
  });

  test('canonical snippet names take precedence over colliding aliases', () => {
    writeSnippet('.opencode/snippets/review.md', 'Review by name');
    writeSnippet('.opencode/snippet/helper.md', '---\naliases: [review, help]\n---\nReview by alias');

    expect(getSnippet('review', projectDir)).toEqual(expect.objectContaining({ name: 'review', content: 'Review by name' }));
    expect(getSnippet('help', projectDir)).toEqual(expect.objectContaining({ name: 'helper', content: 'Review by alias' }));
    expect(expandSnippets('Use #review and #help', projectDir)).toBe('Use Review by name and Review by alias');
  });

  test('canonical snippet names override earlier same-directory aliases', () => {
    writeSnippet('.opencode/snippet/alias-first.md', '---\naliases: [review, assist]\n---\nReview by alias');
    writeSnippet('.opencode/snippet/review.md', 'Review by name');

    const snippetDir = path.join(projectDir, '.opencode', 'snippet');
    const originalReaddirSync = fs.readdirSync;
    fs.readdirSync = function readdirSync(dir, ...args) {
      if (dir === snippetDir) return ['alias-first.md', 'review.md'];
      return originalReaddirSync.call(fs, dir, ...args);
    };

    try {
      expect(getSnippet('review', projectDir)).toEqual(expect.objectContaining({ name: 'review', content: 'Review by name' }));
      expect(getSnippet('assist', projectDir)).toEqual(expect.objectContaining({ name: 'alias-first', content: 'Review by alias' }));
      expect(expandSnippets('Use #review and #assist', projectDir)).toBe('Use Review by name and Review by alias');
    } finally {
      fs.readdirSync = originalReaddirSync;
    }
  });

  test('creates updates and deletes snippets', () => {
    expect(createSnippet('custom-one', { content: 'Body', aliases: ['co'] }, projectDir, 'project')).toEqual(
      expect.objectContaining({ name: 'custom-one', content: 'Body', aliases: ['co'] }),
    );
    expect(updateSnippet('custom-one', { content: 'Updated' }, projectDir)).toEqual(
      expect.objectContaining({ name: 'custom-one', content: 'Updated', aliases: ['co'] }),
    );
    deleteSnippet('custom-one', projectDir);
    expect(getSnippet('custom-one', projectDir)).toBeNull();
  });

  test('expands snippets recursively with prepend and append blocks', () => {
    writeSnippet('.opencode/snippet/base.md', 'Base text');
    writeSnippet('.opencode/snippet/review.md', '<prepend>Before</prepend>Review #base<append>After</append>');

    expect(expandSnippets('Please #review', projectDir)).toBe('Before\n\nPlease Review Base text\n\nAfter');
  });

  test('refuses a new snippet under a name or alias already in use', () => {
    writeSnippet('.opencode/snippet/review.md', '---\naliases: [rev]\n---\nOriginal');

    expect(() => createSnippet('review', { content: 'Other' }, projectDir, 'project')).toThrow('already exists');
    expect(() => createSnippet('rev', { content: 'Other' }, projectDir, 'project')).toThrow('already exists');
    expect(getSnippet('review', projectDir)?.content).toBe('Original');
  });

  test('renames a snippet with its fields', () => {
    writeSnippet('.opencode/snippet/old-name.md', '---\naliases: [on]\n---\nBody');

    expect(updateSnippet('old-name', { name: 'new-name', content: 'Changed' }, projectDir)).toEqual(
      expect.objectContaining({ name: 'new-name', content: 'Changed', aliases: ['on'], source: 'project' }),
    );
    expect(fs.existsSync(path.join(projectDir, '.opencode', 'snippet', 'old-name.md'))).toBe(false);
    expect(getSnippet('on', projectDir)).toEqual(expect.objectContaining({ name: 'new-name' }));
  });

  test('renames a snippet by case alone', () => {
    writeSnippet('.opencode/snippet/fix-pr.md', 'Body');

    expect(updateSnippet('fix-pr', { name: 'Fix-PR' }, projectDir)).toEqual(expect.objectContaining({ name: 'Fix-PR', content: 'Body' }));
    expect(fs.readdirSync(path.join(projectDir, '.opencode', 'snippet'))).toEqual(['Fix-PR.md']);
  });

  test('refuses a rename onto a name or alias in use and keeps the snippet', () => {
    writeSnippet('.opencode/snippet/first.md', 'One');
    writeSnippet('.opencode/snippet/second.md', '---\naliases: [two]\n---\nTwo');

    expect(() => updateSnippet('first', { name: 'second', content: 'Lost' }, projectDir)).toThrow('already exists');
    expect(() => updateSnippet('first', { name: 'two' }, projectDir)).toThrow('already exists');
    expect(getSnippet('first', projectDir)?.content).toBe('One');
    expect(getSnippet('second', projectDir)?.content).toBe('Two');
  });

  test('previews an unsaved body with its blocks and the snippets it names', () => {
    const body = '<prepend>Before</prepend>Use #base<append>After</append>';
    writeSnippet('.opencode/snippet/base.md', '<append>Base after</append>Base text');

    expect(previewSnippet(body, projectDir)).toBe('Before\n\nUse Base text\n\nAfter\n\nBase after');
    // The same body saved and used sends the same text.
    writeSnippet('.opencode/snippet/saved.md', body);
    expect(expandSnippets('#saved', projectDir)).toBe(previewSnippet(body, projectDir));
  });

  test('rejects invalid snippet names', () => {
    expect(() => createSnippet('../bad', { content: '' }, projectDir, 'project')).toThrow('Snippet name');
  });
});

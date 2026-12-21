import { expect, spyOn, test } from 'bun:test';
import { installBadge, planScopedInstall, planScopedUninstall, readScopedCatalog } from './scopedCatalog';

test('catalog uses each environment’s identity and only installs on the missing environment', async () => {
  const targets = [
    { machine: null, directory: null, projectId: null, label: 'This computer' },
    { machine: 'abcdef123456', directory: '/nodes/abcdef123456@settings', projectId: null, label: 'Peer' },
  ];
  const commit = 'a'.repeat(40);
  const name = 'review';
  const skillDir = `skills/${name}`;
  const contentDigest = 'b'.repeat(64);
  const calls: { target: string | null; method: string; body: unknown }[] = [];
  let remoteCopy: 'missing' | 'conflict' | 'offline' = 'missing';
  const fetchStub: typeof fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input instanceof Request ? input : new URL(input, 'http://localhost'), init);
    const target = req.headers.get('x-opencode-directory');
    const url = new URL(req.url);
    const id = target ? 'custom:peer' : 'custom:host';
    const source = 'owner/repo';
    if (url.pathname === '/api/config/skills/catalog/scoped') {
      if (target && remoteCopy === 'offline') return Response.json({}, { status: 503 });
      return Response.json({ ok: true, scopedWrites: true, sources: [{ id, label: target ? 'Peer catalog' : 'Host catalog', source }] });
    }
    if (url.pathname === '/api/config/skills/catalog/source' && req.method === 'GET' && url.searchParams.get('sourceId') === id) {
      return Response.json({ ok: true, commit, items: [{ sourceId: id, repoSource: source, skillDir, skillName: name,
        installable: true, gitIdentityId: target ? 'peer-identity' : 'host-identity',
        installed: target ? { isInstalled: false } : { isInstalled: true, scope: 'user', source: 'opencode', installationId: 'host-installation', contentDigest },
      }] });
    }
    if (url.pathname === '/api/config/skills') return Response.json({ skills: !target || remoteCopy === 'conflict' ? [{ name, scope: 'user', source: 'opencode', path: `/fixture/${skillDir}/SKILL.md` }] : [] });
    if (url.pathname === '/api/config/skills/catalog/install-pinned') {
      calls.push({ target, method: req.method, body: await req.json() });
      return calls.length === 1 ? Response.json({}, { status: 503 }) : Response.json({ ok: true, installed: [{ skillDir, commit }], skipped: [] });
    }
    throw new Error('Unexpected route');
  }, { preconnect: () => {} });
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(fetchStub);
  let current = true;
  const assertCurrent = () => { if (!current) throw new Error('Scope changed'); };
  const read = () => readScopedCatalog(targets, assertCurrent, new AbortController().signal, false);
  try {
    const data = await read();
    const row = [...data.rows.values()][0];
    expect(installBadge(row).state.kind).toBe('mixed');
    expect([...data.sourceLayers.values()][0].state.kind).toBe('mixed');
    const [local, remote] = planScopedInstall(row, 'agents');
    expect(local.status).toBe('installed');
    expect(local.apply).toBeUndefined();
    expect(remote.status).toBe('ready');
    expect(await remote.apply?.(assertCurrent)).toBe('failed');
    current = false;
    expect(await remote.apply?.(assertCurrent)).toBe('failed');
    expect(calls).toHaveLength(1);
    current = true;
    expect(await remote.apply?.(assertCurrent)).toBe('installed');
    expect(calls).toEqual(Array.from({ length: 2 }, () => ({ target: encodeURIComponent(targets[1].directory!), method: 'POST', body: {
      commit, source: 'owner/repo', sourceId: 'custom:peer', gitIdentityId: 'peer-identity', scope: 'user', targetSource: 'agents',
      selections: [{ skillDir }],
    } })));
    const [removeLocal, keepRemote] = planScopedUninstall(row);
    expect(removeLocal.status).toBe('ready');
    expect(keepRemote.apply).toBeUndefined();
    remoteCopy = 'conflict';
    expect(planScopedInstall([...(await read()).rows.values()][0], 'opencode')[1].status).toBe('conflict');
    remoteCopy = 'offline';
    expect(installBadge([...(await read()).rows.values()][0]).state.kind).toBe('unavailable');
  } finally {
    fetchSpy.mockRestore();
  }
});

test('a verified project Agents receipt wins over an environment OpenCode row', async () => {
  const target = { machine: null, directory: '/fixture/project', projectId: 'project', label: 'This computer' };
  const contentDigest = 'b'.repeat(64);
  const project = { isInstalled: true, scope: 'project', source: 'agents', installationId: 'project-copy', contentDigest };
  const source = { id: 'custom:fixture', label: 'Fixture', source: 'owner/repo' };
  let deleted: URLSearchParams | undefined;
  let installed: Omit<typeof project, 'contentDigest'> & { contentDigest?: string } = project;
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input instanceof Request ? input : new URL(input, 'http://localhost'), init);
    const url = new URL(req.url);
    if (url.pathname.endsWith('/catalog/scoped')) return Response.json({ ok: true, scopedWrites: true, sources: [source] });
    if (url.pathname.endsWith('/catalog/source')) return Response.json({ ok: true, commit: 'a'.repeat(40), items: [{
      sourceId: source.id, repoSource: source.source, skillDir: 'skills/review', skillName: 'review', installable: true, installed,
    }] });
    if (url.pathname === '/api/config/skills') return Response.json({ skills: [{ name: 'review', scope: 'user', source: 'opencode', path: '/fixture/home/skills/review/SKILL.md' }] });
    if (url.pathname.endsWith('/catalog/installed/review') && req.method === 'DELETE') {
      deleted = url.searchParams;
      return Response.json({ ok: true });
    }
    throw new Error('Unexpected route');
  }, { preconnect: () => {} }));
  const current = () => {};
  const read = async () => [...(await readScopedCatalog([target], current, new AbortController().signal, false)).rows.values()][0];
  try {
    const row = await read();
    expect(installBadge(row).groups[0]?.value).toBe('installed:agents');
    expect(planScopedInstall(row, 'agents')[0].status).toBe('installed');
    const [step] = planScopedUninstall(row);
    expect(step.status).toBe('ready');
    expect(await step.apply?.(current)).toBe('installed');
    expect(Object.fromEntries(deleted ?? [])).toEqual({ directory: target.directory, projectId: target.projectId, scope: 'project', source: 'agents', installationId: 'project-copy', contentDigest });
    installed = { ...project, contentDigest: undefined };
    expect(planScopedUninstall(await read())[0].status).toBe('conflict');
  } finally {
    fetchSpy.mockRestore();
  }
});

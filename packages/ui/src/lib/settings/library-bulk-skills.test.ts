import { expect, spyOn, test } from 'bun:test';
import { readScopedSkill, skillAdapter, writeScopedSkill } from './library-bulk-skills';
import { configureRuntimeUrlResolver, getRuntimeUrlResolver, setRuntimeUrlResolver } from '@/lib/runtime-url';
import { serveTestHttp } from '@/lib/test-http-server';
import { opencodeClient } from '@/lib/opencode/client';

test('skill text reads and writes target the linked checkout and refuse a baseline from another machine', async () => {
  const target = { machine: 'abcdef123456', label: 'Fixture', directory: '/nodes/abcdef123456/fixture', projectId: null };
  const path = '/fixture/.agents/skills/review/SKILL.md';
  const skill = { name: 'review', path, scope: 'project', source: 'agents' };
  const writes: string[] = [];
  const headers: Array<string | undefined> = [];
  const server = await serveTestHttp(async (request, response) => {
    headers.push(request.headers['x-opencode-directory']?.toString());
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/api/config/skills' && request.method === 'GET') {
      response.end(JSON.stringify({ skills: [skill, { ...skill, name: 'global', scope: 'user' }] }));
      return;
    }
    if (request.url === '/api/config/skills/review' && request.method === 'GET') {
      response.end(JSON.stringify({ sources: { md: { ...skill, exists: true, instructions: 'before' } } }));
      return;
    }
    if (request.url === '/api/config/skills/review/instructions' && request.method === 'PATCH') {
      for await (const chunk of request) writes.push(String(chunk));
      response.end('{}');
      return;
    }
    response.statusCode = 404;
    response.end('{}');
  });
  const previous = getRuntimeUrlResolver();
  try {
    configureRuntimeUrlResolver({ apiBaseUrl: server.url.href });
    const list = await skillAdapter.list(target);
    expect(list.map((item) => item.label)).toEqual(['review']);
    const { id } = list[0];
    const { text, baseline } = await skillAdapter.read(target, id);
    expect(text).toBe('before');
    await expect(skillAdapter.write({ ...target, machine: '123456abcdef' }, id, baseline, 'wrong target')).rejects.toThrow();
    await expect(skillAdapter.write(target, id, {}, 'wrong baseline')).rejects.toThrow();
    await skillAdapter.write(target, id, baseline, 'after');
    expect(JSON.parse(writes.join(''))).toEqual({ scope: 'project', targetPath: path, expectedInstructions: 'before', instructions: 'after' });
    expect(headers).toEqual(Array.from({ length: 4 }, () => encodeURIComponent(target.directory)));
  } finally {
    setRuntimeUrlResolver(previous);
    server.close();
  }
});

test('a description edit keeps other fields and refuses a replaced baseline', async () => {
  const target = { machine: null, label: 'Local', directory: null, projectId: null };
  const row = { name: 'review', path: '/fixture/skills/review/SKILL.md', scope: 'user', source: 'opencode', renamable: true };
  const writes: unknown[] = [];
  let description = 'Review code';
  let instructions = 'Before';
  const server = await serveTestHttp(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture');
    response.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/api/config/skills' && url.searchParams.get('machineOnly') === '1') {
      response.end(JSON.stringify({ skills: [row] }));
    } else if (url.pathname === '/api/config/skills/review') {
      response.end(JSON.stringify({ sources: { md: { ...row, exists: true, description, instructions, disableModelInvocation: true } } }));
    } else if (url.pathname === '/api/config/skills/review/instructions') {
      let body = '';
      for await (const chunk of request) body += String(chunk);
      writes.push(JSON.parse(body));
      response.end('{}');
    } else response.end('[]');
  });
  const previous = getRuntimeUrlResolver();
  try {
    configureRuntimeUrlResolver({ apiBaseUrl: server.url.href });
    const baseline = await readScopedSkill(target, 'review');
    if (!baseline) throw new Error('Missing fixture skill');
    instructions = 'Changed independently';
    const edit = { field: 'description', value: 'Review a change' } as const;
    await writeScopedSkill(target, 'review', baseline, edit, () => {}, () => {});
    expect(writes).toEqual([{ scope: 'user', targetPath: row.path, field: 'description', expected: 'Review code', value: 'Review a change' }]);
    description = 'Changed elsewhere';
    await expect(writeScopedSkill(target, 'review', baseline, edit, () => {}, () => {})).rejects.toThrow();
    expect(writes).toHaveLength(1);
  } finally {
    setRuntimeUrlResolver(previous);
    server.close();
  }
});

test('a legacy peer receives no permission or invocation mutation when the scoped route is missing', async () => {
  const target = { machine: 'abcdef123456', label: 'Legacy', directory: '/nodes/abcdef123456/fixture', projectId: 'fixture' };
  const row = { name: 'review', path: '/fixture/.agents/skills/review/SKILL.md', scope: 'project', source: 'agents', renamable: true };
  const puts: string[] = [];
  const policies = spyOn(opencodeClient, 'getIntegrationPolicies').mockResolvedValue([
    { resource: 'skill:review', effect: 'deny', path: '/home/fixture/.config/opencode/opencode.json' },
  ]);
  const server = await serveTestHttp((request, response) => {
    const url = new URL(request.url ?? '/', 'http://fixture');
    response.setHeader('Content-Type', 'application/json');
    if (request.method !== 'GET') puts.push(url.pathname);
    if (url.pathname === '/api/config/skills') response.end(JSON.stringify({ skills: [row] }));
    else if (url.pathname === '/api/config/skills/review') {
      response.end(JSON.stringify({ sources: { md: { ...row, exists: true, description: 'Review', instructions: 'Before', disableModelInvocation: false } } }));
    } else if (url.pathname === '/api/config/skill-switch') response.end('{}');
    else { response.statusCode = 404; response.end('{}'); }
  });
  const previous = getRuntimeUrlResolver();
  try {
    configureRuntimeUrlResolver({ apiBaseUrl: server.url.href });
    const denied = await readScopedSkill(target, 'review');
    if (!denied) throw new Error('Missing fixture skill');
    expect(denied.policy?.switchable).toBe(false);
    await expect(writeScopedSkill(target, 'review', denied, { field: 'use', value: 'manual' }, () => {}, () => {})).rejects.toThrow();
    policies.mockResolvedValue([]);
    const enabled = await readScopedSkill(target, 'review');
    if (!enabled) throw new Error('Missing fixture skill');
    await expect(writeScopedSkill(target, 'review', enabled, { field: 'use', value: 'off' }, () => {}, () => {})).rejects.toThrow();
    expect(puts).toEqual(Array.from({ length: 3 }, () => '/api/config/skill-switch/scoped'));
  } finally {
    policies.mockRestore();
    setRuntimeUrlResolver(previous);
    server.close();
  }
});

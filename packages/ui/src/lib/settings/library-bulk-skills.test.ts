import { expect, test } from 'bun:test';
import { skillAdapter } from './library-bulk-skills';
import { configureRuntimeUrlResolver, getRuntimeUrlResolver, setRuntimeUrlResolver } from '@/lib/runtime-url';
import { serveTestHttp } from '@/lib/test-http-server';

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

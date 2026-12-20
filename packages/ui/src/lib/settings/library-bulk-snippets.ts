import { z } from 'zod';
import { locationOf } from '@/lib/locations/location';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { captureRuntimeInstance } from '@/lib/runtime-switch';
import type { LibraryTextAdapter } from './library-bulk-text';
import type { LibraryTarget } from './library-target';

const path = '/api/config/snippets';
const name = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/i);
const summary = z.array(z.object({ name, source: z.enum(['global', 'project']) }));
const body = z.object({ status: z.literal('ok'), revision: z.string().regex(/^[a-f0-9]{64}$/), content: z.string() });
const baselines = new WeakMap<object, { key: string; revision: string; isCurrentVisit: () => boolean }>();

const routeOf = (target: LibraryTarget) => {
  const location = locationOf(target.directory);
  const scope = target.directory && target.directory !== `/nodes/${target.machine}@settings` ? 'project' : 'global';
  if (location.kind === 'space' || (location.kind === 'node' ? location.nodeId !== target.machine : target.machine !== null)
    || (target.projectId !== null && scope !== 'project')) {
    throw new Error('invalid_target');
  }
  return { directory: target.directory, query: { scope, projectId: target.projectId, directory: location.kind === 'local' ? target.directory : null } };
};
const keyFor = (target: LibraryTarget, id: string) => JSON.stringify([target.machine, target.directory, target.projectId, id]);
const bodyPath = (id: string) => `${path}/${encodeURIComponent(name.parse(id))}/body`;

export const snippetAdapter: LibraryTextAdapter = {
  async list(target) {
    const isCurrentVisit = captureRuntimeInstance();
    const route = routeOf(target);
    const response = await runtimeFetch(path, { ...route, cache: 'no-store', isCurrentVisit });
    if (!response.ok || !isCurrentVisit()) throw new Error(`snippet_list_${response.status}`);
    return summary.parse(await response.json())
      .filter((entry) => entry.source === route.query.scope)
      .map(({ name }) => ({ id: name.toLowerCase(), label: name }));
  },
  async read(target, id) {
    const isCurrentVisit = captureRuntimeInstance();
    const response = await runtimeFetch(bodyPath(id), { ...routeOf(target), cache: 'no-store', isCurrentVisit });
    if (!response.ok || !isCurrentVisit()) throw new Error(`snippet_read_${response.status}`);
    const { content, revision } = body.parse(await response.json());
    const baseline = {};
    baselines.set(baseline, { key: keyFor(target, id), revision, isCurrentVisit });
    return { text: content, baseline };
  },
  async write(target, id, baseline, text) {
    const current = typeof baseline === 'object' && baseline !== null ? baselines.get(baseline) : undefined;
    if (!current || current.key !== keyFor(target, id) || !current.isCurrentVisit()) throw new Error('stale_baseline');
    const response = await runtimeFetch(bodyPath(id), {
      ...routeOf(target), method: 'PUT', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
      body: JSON.stringify({ expectedRevision: current.revision, content: text }), isCurrentVisit: current.isCurrentVisit,
    });
    if (!response.ok || !current.isCurrentVisit()) throw new Error(`snippet_write_${response.status}`);
    body.parse(await response.json());
  },
};

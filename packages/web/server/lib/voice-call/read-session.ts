import path from 'node:path';
import { z } from 'zod';
import type { Request } from '../shared/http-contracts.js';
import { unwrapOpenCodeResponse } from '../opencode/response-envelope.js';
import { directoryHeaderFailure, requestedDirectories } from '../upstreams/forwarder.js';
import { isSpaceDirectory, normalizeRemoteDirectory } from '../upstreams/remote-directory.js';
import { isUnderNodesRoot } from '../nodes/paths.js';

type Options = {
  buildOpenCodeUrl: (path: string, prefix?: string | null) => string;
  getOpenCodeAuthHeaders: () => { Authorization?: string | undefined };
  isSpaceSession: (sessionId: string) => boolean;
};

const notFound = z.object({ _tag: z.literal('SessionNotFoundError'), sessionID: z.string() });
const sessionRecord = z.object({ id: z.string(), location: z.object({ directory: z.string() }) });
export function createVoiceSessionReader(options: Options) {
  return async function readVoiceSession(req: Request, sessionId: string, directory: string): Promise<{ id: string; directory: string } | null> {
    if (!sessionId || !path.isAbsolute(directory) || directoryHeaderFailure(req)) throw new Error('Invalid session scope');
    const canonical = normalizeRemoteDirectory(directory);
    if (!canonical || isSpaceDirectory(canonical) || isUnderNodesRoot(canonical) || options.isSpaceSession(sessionId)) throw new Error('Unsupported session runtime');
    const requestUrl = new URL(req.originalUrl || req.url, 'http://localhost');
    if (/^\/api\/spaces\//i.test(requestUrl.pathname)) throw new Error('Unsupported session runtime');
    for (const named of requestedDirectories(req, requestUrl)) {
      if (normalizeRemoteDirectory(named) !== canonical) throw new Error('Conflicting session scope');
    }

    const headers = new Headers({ Accept: 'application/json', 'x-opencode-directory': encodeURIComponent(directory) });
    const authorization = options.getOpenCodeAuthHeaders().Authorization;
    if (authorization) headers.set('Authorization', authorization);
    const response = await fetch(options.buildOpenCodeUrl(`/api/session/${encodeURIComponent(sessionId)}`, ''), {
      headers,
      redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) {
      const error = notFound.safeParse(await response.json().catch(() => null));
      if (error.data?.sessionID === sessionId) return null;
      throw new Error('Unverified session not found');
    }
    if (!response.ok) throw new Error('Session read failed');
    const { data: value } = sessionRecord.safeParse(unwrapOpenCodeResponse(await response.json()));
    if (!value) throw new Error('Invalid session response');
    return { id: value.id, directory: value.location.directory };
  };
}

import type { Application, Request, Response } from '../shared/http-contracts.js';
import { editCanonicalSnippetBody } from './snippets.js';
import { namesCheckout, type ResolveRegisteredCheckout } from '../projects/registered-checkout.js';
import { z } from 'zod';

type Dependencies = {
  resolveRegisteredCheckout: ResolveRegisteredCheckout;
};

const selector = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('global'), projectId: z.undefined() }),
  z.object({ scope: z.literal('project'), projectId: z.string().min(1).optional() }),
]);
const body = z.strictObject({ expectedRevision: z.string().regex(/^[a-f0-9]{64}$/), content: z.string() });

export function registerSnippetBodyRoutes(app: Application, { resolveRegisteredCheckout }: Dependencies) {
  const answer = (write: boolean) => async (req: Request<unknown, { name: string }>, res: Response) => {
    const target = selector.safeParse(req.query);
    const update = write ? body.safeParse(req.body) : null;
    if (!target.success || update?.success === false) return res.status(400).json({ code: 'invalid_snippet_edit' });
    try {
      let destination: Parameters<typeof editCanonicalSnippetBody>[1];
      if (target.data.scope === 'project') {
        const checkout = await resolveRegisteredCheckout(req);
        if (!checkout) return res.status(409).json({ code: 'project_changed' });
        destination = { scope: 'project', directory: checkout.directory };
      } else {
        if (namesCheckout(req)) return res.status(409).json({ code: 'project_changed' });
        destination = { scope: 'global' };
      }
      const result = editCanonicalSnippetBody(req.params.name, destination, update?.data);
      if (result.status === 'ok') return res.json(result);
      const status = result.status === 'changed' ? 409 : result.status === 'missing' ? 404 : 400;
      return res.status(status).json({ code: `snippet_${result.status}` });
    } catch {
      return res.status(500).json({ code: 'snippet_storage_error' });
    }
  };
  app.get('/api/config/snippets/:name/body', answer(false));
  app.put('/api/config/snippets/:name/body', answer(true));
}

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
const alias = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/i);
const fields = body.partial({ content: true }).extend({
  description: z.string().optional(),
  aliases: z.strictObject({ add: z.array(alias), remove: z.array(z.string().min(1)) }).optional(),
}).refine((value) => value.content !== undefined || value.description !== undefined || value.aliases !== undefined);

export function registerSnippetBodyRoutes(app: Application, { resolveRegisteredCheckout }: Dependencies) {
  const answer = (write: boolean, includeFields = false) => async (req: Request<unknown, { name: string }>, res: Response) => {
    const target = selector.safeParse(req.query);
    const update = write ? (includeFields ? fields : body).safeParse(req.body) : null;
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
      const result = editCanonicalSnippetBody(req.params.name, destination, update?.data, includeFields);
      if (result.status === 'ok') return res.json(includeFields ? result : { status: result.status, content: result.content, revision: result.revision });
      const status = result.status === 'changed' ? 409 : result.status === 'missing' ? 404 : 400;
      return res.status(status).json({ code: `snippet_${result.status}` });
    } catch {
      return res.status(500).json({ code: 'snippet_storage_error' });
    }
  };
  app.get('/api/config/snippets/:name/body', answer(false));
  app.put('/api/config/snippets/:name/body', answer(true));
  app.get('/api/config/snippets/:name/fields', answer(false, true));
  app.put('/api/config/snippets/:name/fields', answer(true, true));
}

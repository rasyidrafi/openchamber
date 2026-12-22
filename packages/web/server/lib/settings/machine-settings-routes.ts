import { z } from 'zod';
import type { Application } from '../shared/http-contracts.js';
import type { createSettingsRuntime } from './settings-runtime.js';
import { registerModelVisibility } from './model-visibility.js';
import { registerMachineProjects } from './machine-projects.js';
import { registerProviderAccountSwitch } from './provider-account-switch.js';
import { registerMachineFields } from './machine-fields.js';

const route = '/api/git/default-identity';
const choice = z.strictObject({ defaultGitIdentityId: z.string().trim().min(1).max(200).nullable() });

export function registerMachineSettingsRoutes(app: Application, storage: Pick<ReturnType<typeof createSettingsRuntime>, 'readSettingsFromDiskMigrated' | 'persistResolvedSettings'>) {
  registerModelVisibility(app, storage);
  registerMachineProjects(app, storage);
  registerProviderAccountSwitch(app, storage);
  registerMachineFields(app, storage);
  app.get(route, async (_req, res) => {
    try {
      const settings = await storage.readSettingsFromDiskMigrated();
      res.set('Cache-Control', 'no-store');
      return res.json(choice.parse({ defaultGitIdentityId: settings?.defaultGitIdentityId || null }));
    } catch { return res.sendStatus(500); }
  });
  app.put(route, async (req, res) => {
    const input = choice.safeParse(req.body);
    if (!input.success) return res.sendStatus(400);
    const { defaultGitIdentityId } = input.data;
    try {
      const settings = await storage.persistResolvedSettings(() => ({ defaultGitIdentityId: defaultGitIdentityId ?? '' }));
      return res.json(choice.parse({ defaultGitIdentityId: settings.defaultGitIdentityId || null }));
    } catch { return res.sendStatus(500); }
  });
}

import type { createSettingsRuntime } from '../settings/settings-runtime.js';
import type { Adapter, Collection } from './contract.js';
import { createGitAdapter } from './git.js';
import { createProviderAdapter } from './providers.js';
import { createPresentationAdapter } from './presentation.js';

export function createLocalSync(settings: ReturnType<typeof createSettingsRuntime>, openchamberDataDir: string): Adapter {
  const git = createGitAdapter({ settings });
  const providers = createProviderAdapter();
  const presentation = createPresentationAdapter({ settings, openchamberDataDir });
  const adapters = {
    gitIdentities: git, gitDefault: git, gitSystem: git,
    providers, models: providers, visibility: presentation, logos: presentation,
  } satisfies Record<Collection, Adapter>;
  return {
    read: (scope, logoId) => adapters[scope.collection].read(scope, logoId),
    write: change => adapters[change.scope.collection].write(change),
  };
}

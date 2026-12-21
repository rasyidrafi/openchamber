import { z } from 'zod';
import { NODE_ID } from '../nodes/registry.js';

export const machineId = z.union([z.literal('local'), z.string().regex(NODE_ID)]);
const id = z.string().min(1).max(512).refine(value => !value.includes('\0'));
const collection = z.enum(['gitIdentities', 'gitDefault', 'gitSystem', 'providers', 'models', 'visibility', 'logos']);
export const syncScope = z.strictObject({ collection, providerId: id.optional() }).refine(
  scope => (scope.collection === 'models' || scope.collection === 'visibility') === (scope.providerId !== undefined),
);
const fields = z.record(z.string(), z.unknown());
export const syncItem = z.strictObject({ id, fields, blocked: z.string().max(64).optional() });
export const syncWrite = z.strictObject({
  scope: syncScope, id, fields, before: syncItem.nullable(), sourceId: id, sourceMachine: machineId,
  confirmedSystem: z.boolean().optional(),
}).refine(change => !change.before || change.before.id === change.id);

export type Collection = z.infer<typeof collection>;
export type Scope = z.infer<typeof syncScope>;
export type Fields = z.infer<typeof fields>;
export type Item = z.infer<typeof syncItem>;
export type Write = z.infer<typeof syncWrite>;
export type Adapter = { read(scope: Scope, logoId?: string): Promise<Item[]>; write(change: Write): Promise<Item> };

export const syncCode = z.enum(['conflict', 'unavailable', 'unsupported', 'forbidden', 'needsSetup', 'invalid']);
export class SyncError extends Error {
  readonly code: z.infer<typeof syncCode>;
  constructor(code: z.infer<typeof syncCode>) {
    super(code);
    this.code = code;
  }
}

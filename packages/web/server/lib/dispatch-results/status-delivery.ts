import { z } from 'zod';
import type { DispatchEntry } from './runtime.js';

const time = z.number().finite().nonnegative();

export const statusEntryFields = {
  reportAt: time.optional(),
  silent: z.literal(true).optional(),
  reminded: z.literal(true).optional(),
  unreported: z.literal(true).optional(),
  waiting: z.object({
    since: time,
    at: time,
    minutes: z.number().finite().positive(),
    waitingFor: z.string(),
    summary: z.string(),
    checkIns: z.number().int().nonnegative(),
    asked: z.literal(true).optional(),
    escalated: z.literal(true).optional(),
    blocked: z.literal(true).optional(),
    on: z.array(z.object({
      kind: z.enum(['shell', 'job', 'subagent', 'session', 'wait', 'workflow']),
      id: z.string().min(1),
      label: z.string(),
      file: z.string().optional(),
      directory: z.string().optional(),
      ended: z.literal(true).optional(),
    })).optional(),
  }).optional(),
  statusNote: z.union([z.string().regex(/^msg_[A-Za-z0-9]{8,64}$/), z.literal(true)]).optional(),
  checkIn: z.object({
    messageId: z.string().regex(/^msg_[A-Za-z0-9]{8,64}$/),
    reason: z.enum(['overdue', 'nothing-runs', 'no-status', 'ended']),
    text: z.string(),
    waitAt: time.optional(),
  }).optional(),
};

type StatusEntry = Pick<DispatchEntry, 'id' | 'waiting' | 'checkIn' | 'reminded' | 'unreported' | 'reportAt' | 'silent' | 'statusNote'>;

interface StatusDeliveryOptions {
  persist: (ids: string[]) => Promise<void>;
}

export const createStatusDelivery = ({ persist }: StatusDeliveryOptions) => {
  const decide = async (entry: StatusEntry): Promise<'legacy'> => {
    if (entry.waiting !== undefined || entry.checkIn !== undefined || entry.reminded !== undefined || entry.unreported !== undefined || entry.reportAt !== undefined || entry.silent !== undefined || entry.statusNote !== undefined) {
      delete entry.waiting;
      delete entry.checkIn;
      delete entry.reminded;
      delete entry.unreported;
      delete entry.reportAt;
      delete entry.silent;
      delete entry.statusNote;
      await persist([entry.id]);
    }
    return 'legacy';
  };

  return { decide };
};

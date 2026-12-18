import { z } from 'zod';
import { watchedItemSchema } from './bound-wait.js';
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
    on: z.array(watchedItemSchema).optional(),
  }).optional(),
  statusNote: z.union([z.string().regex(/^msg_[A-Za-z0-9]{8,64}$/), z.literal(true)]).optional(),
  checkIn: z.object({
    messageId: z.string().regex(/^msg_[A-Za-z0-9]{8,64}$/),
    reason: z.enum(['overdue', 'nothing-runs', 'no-status', 'ended']),
    text: z.string(),
    waitAt: time.optional(),
  }).optional(),
};

type StatusEntry = Pick<DispatchEntry, 'id' | 'parentSessionId' | 'sessionId' | 'dispatchedAt' | 'afterIdleId' | 'waiting' | 'checkIn' | 'reminded' | 'unreported' | 'reportAt' | 'silent' | 'statusNote'>;

const CHECK_IN_SOURCE = 'openchamber-check-in';

interface StatusDeliveryOptions {
  persist: (ids: string[]) => Promise<void>;
  postToChild: (sessionId: string, message: { id: string; text: string; description: string; metadata: { source: typeof CHECK_IN_SOURCE; reason: string; parentSessionID: string }; delivery: 'steer'; resume: true }) => Promise<void>;
}

const hasStatus = (value: unknown): value is { status: unknown } =>
  value !== null && (typeof value === 'object' || typeof value === 'function') && 'status' in value;

export const createStatusDelivery = ({ persist, postToChild }: StatusDeliveryOptions) => {
  const sendSavedCheckIn = async (entry: StatusEntry, reportAt: number | null, newestIdleId: string | null) => {
    const checkIn = entry.checkIn;
    if (!checkIn) return;
    const unusedReport = reportAt !== null && reportAt > Math.max(entry.reportAt ?? 0, entry.dispatchedAt);
    if (!unusedReport && newestIdleId === entry.afterIdleId) {
      try {
        await postToChild(entry.sessionId, {
          id: checkIn.messageId,
          text: checkIn.text,
          description: 'Status check',
          metadata: { source: CHECK_IN_SOURCE, reason: checkIn.reason, parentSessionID: entry.parentSessionId },
          delivery: 'steer',
          resume: true,
        });
      } catch (error) {
        if (!hasStatus(error) || (error.status !== 409 && error.status !== 404)) throw error;
      }
      console.log(`[dispatch-results] checked in with ${entry.sessionId} (${checkIn.reason})`);
    } else {
      console.log(`[dispatch-results] dropped a check-in with ${entry.sessionId}: it went on since`);
    }
  };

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

  return { decide, sendSavedCheckIn };
};

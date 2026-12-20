import type { GlobalMessageStreamHub, GlobalStreamEvent } from '../event-stream/global-hub.js';
import { isString } from '../shared/object-guards.js';
import { purgeVoiceHistory } from './history.js';

const purgeDeletedVoiceSession = async (dataDir: string, event: GlobalStreamEvent) => {
  if (event.spaceId || event.nodeId) return;
  for (const payload of event.translated()) {
    const id = payload.type === 'session.deleted' ? payload.properties?.sessionID : null;
    if (isString(id) && id) await purgeVoiceHistory(dataDir, id);
  }
};

export const followDeletedVoiceSessions = (dataDir: string, hub: Pick<GlobalMessageStreamHub, 'subscribeEvent'>) =>
  hub.subscribeEvent(event => purgeDeletedVoiceSession(dataDir, event).catch(() => console.warn('[voice-call] Could not remove deleted session history')));

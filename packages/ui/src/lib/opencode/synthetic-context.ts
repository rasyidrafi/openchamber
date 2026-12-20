import type { OpenCodeClient, SessionInboxDelivery } from '@opencode/client'
import type { ContextPartMetadata } from '@/lib/messages/contextParts'
import { toJsonRecord } from './json'

export type SyntheticContextInput = {
  id?: string
  text: string
  metadata?: ContextPartMetadata
  description?: string
}

type SyntheticRequest = Parameters<OpenCodeClient['session']['synthetic']>[0]

export async function admitSyntheticContext(
  params: { id: string; delivery?: SessionInboxDelivery; onSyntheticAccepted?: (id: string) => void | Promise<void> },
  item: SyntheticContextInput,
  send: (request: SyntheticRequest) => Promise<object>,
  requestId = item.id,
): Promise<void> {
  await send({
    sessionID: params.id,
    id: requestId,
    text: item.text,
    description: item.description,
    metadata: item.metadata ? toJsonRecord(item.metadata) : undefined,
    delivery: params.delivery,
    resume: false,
  })
  if (item.id) await params.onSyntheticAccepted?.(item.id)
}

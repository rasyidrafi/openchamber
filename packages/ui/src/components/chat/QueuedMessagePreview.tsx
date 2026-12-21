import React from 'react';
import { useCommentSnippetTriggers } from '@/components/comments/commentSnippets';
import { useThemeSystem } from '@/contexts/useThemeSystem';
import { isVSCodeRuntime } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import { getQueuedMessagePreview } from '@/lib/messages/queuedMessagePreview';
import { referenceLinkChip } from '@/lib/messages/referenceLinkChip';
import { sessionMentionChip } from '@/lib/messages/sessionMentionChip';
import { sessionLinkKey } from '@/lib/sessionLinks';
import { useRepositoryUrlMatcher } from '@/lib/source-control/repositoryUrlMatcher';
import { useTrackerUrlMatcher } from '@/lib/trackers/matchTrackerUrl';
import type { QueuedMessage } from '@/stores/messageQueueStore';
import { ComposerPreview } from './composer/ComposerPreview';
import { toProjectRelativeMentionPath } from './composer/attachments/filePaths';
import { findReferenceLinks } from './composer/referenceLinks';

type PreviewChip = { label: string; title: string; iconHref: string };

export const QueuedMessagePreview = React.memo(({ message, directory }: { message: QueuedMessage; directory: string }) => {
    const { t } = useI18n();
    const { currentTheme } = useThemeSystem();
    const urls = useRepositoryUrlMatcher();
    const trackers = useTrackerUrlMatcher();
    const knownSnippetTriggers = useCommentSnippetTriggers();
    const content = message.content.trim();
    const line = content.split('\n', 1)[0] || getQueuedMessagePreview(message);
    if (!line) return t('chat.queuedMessage.empty');

    const sessionLinkChips = new Map<string, PreviewChip>();
    const referenceLinkChips = new Map<string, PreviewChip>();
    for (const part of message.context ?? []) {
        if (part.kind !== 'context') continue;
        const item = part.metadata.openchamberContext;
        if (item.kind === 'session' || item.kind === 'session-message') {
            const chip = sessionMentionChip(item);
            const key = sessionLinkKey({ sessionId: item.sessionId, messageId: item.messageId ?? null });
            sessionLinkChips.set(key, { ...chip, iconHref: `#oc-${chip.icon}` });
        } else if (item.kind === 'shared-page' && item.receivedId) {
            const label = item.title || item.host;
            referenceLinkChips.set(`https://${item.host}/p/${item.receivedId}`, { label, title: label, iconHref: '#oc-pages' });
        } else if (item.kind === 'repository-issue' || item.kind === 'repository-discussion' || item.kind === 'change-request'
            || item.kind === 'tracker-item' || item.kind === 'guest-issue' || item.kind === 'guest-pr') {
            const chip = referenceLinkChip(item.kind === 'guest-issue' || item.kind === 'guest-pr' ? { ...item, kind: 'guest' } : item, urls.descriptorOf);
            const preview = { ...chip, iconHref: `#oc-${chip.icon}` };
            referenceLinkChips.set(item.url, preview);
            if (item.kind === 'change-request') for (const link of item.sourceLinks ?? []) referenceLinkChips.set(link, preview);
        }
    }
    if (!message.context && !isVSCodeRuntime()) {
        for (const { link, target } of findReferenceLinks(line, urls, trackers)) {
            if (target.source === 'repository-url') continue;
            const chip = referenceLinkChip(target.source === 'tracker'
                ? { kind: 'tracker-item', provider: target.provider, identifier: target.identifier, title: '' }
                : { kind: target.kind === 'pull' ? 'change-request' : 'repository-issue', provider: target.provider, number: target.number, title: '' }, urls.descriptorOf);
            referenceLinkChips.set(link, { label: chip.label.trim(), title: link, iconHref: `#oc-${chip.icon}` });
        }
    }
    const confirmedMentions = new Set((message.attachments ?? []).flatMap(({ serverPath }) =>
        serverPath ? [serverPath, toProjectRelativeMentionPath(serverPath, directory)] : []));
    return (
        <ComposerPreview text={line} limit={100} more={content.length > line.length} context={{
            inputMode: 'normal', fileIconVariant: currentTheme.metadata.variant,
            attachmentFilenames: (message.attachments ?? []).map((file) => file.filename),
            knownAgentNames: new Set(message.agentMention ? [message.agentMention.toLowerCase()] : []),
            knownSkillNames: new Set(message.skills?.map((skill) => skill.toLowerCase())), knownSnippetTriggers, knownSlashNames: new Set(),
            confirmedMentions, sessionLinkChips, referenceLinkChips,
        }} />
    );
});

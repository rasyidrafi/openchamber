import React from 'react';
import { useShallow } from 'zustand/react/shallow';
import { isVSCodeRuntime } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import { appOwnOrigins } from '@/lib/router/appOrigins';
import { findSessionLinks, sessionLinkKey } from '@/lib/sessionLinks';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { INLINE_REFERENCE_CHIP_CLASS, REFERENCE_CHIP_LABEL_CLASS } from '@/lib/messages/inlineMessageLinks';
import { composerChipRanges } from './editor/composerLanguage';
import type { ComposerLanguageContext } from './language/tokenize';

export function ComposerPreview({ text, context, limit = text.length, more }: {
    text: string;
    context: ComposerLanguageContext;
    limit?: number;
    more?: boolean;
}) {
    const { t } = useI18n();
    const origins = context.sessionLinkOrigins ?? appOwnOrigins();
    const missing = isVSCodeRuntime() ? [] : findSessionLinks(text, origins).filter(({ start, target }) =>
        start < limit && !context.sessionLinkChips?.get(sessionLinkKey(target))?.label);
    const titles = useGlobalSessionsStore(useShallow((state) => missing.length
        ? missing.map(({ target }) => state.entityById.get(target.sessionId)?.title)
        : undefined));
    const sessionLinkChips = new Map(context.sessionLinkChips);
    missing.forEach(({ target }, index) => {
        const label = titles?.[index] || t('chat.workStatus.section.session');
        sessionLinkChips.set(sessionLinkKey(target), { label, title: label, iconHref: target.messageId ? '#oc-double-quotes-l' : '#oc-chat-3' });
    });
    const nodes: React.ReactNode[] = [];
    let cursor = 0;
    for (const { start, end, widget } of composerChipRanges(text, { ...context, sessionLinkChips, sessionLinkOrigins: origins })) {
        if (start < cursor) continue;
        if (start >= limit) break;
        nodes.push(text.slice(cursor, start));
        nodes.push(
            <span key={start} className={INLINE_REFERENCE_CHIP_CLASS} style={{ maxWidth: 'min(18rem, 60%)' }} title={widget.title}>
                <svg className="block size-[1.1em] shrink-0" aria-hidden="true"><use href={widget.iconHref} /></svg>
                <span dir="auto" className={REFERENCE_CHIP_LABEL_CLASS}>{widget.label}</span>
            </span>,
        );
        cursor = end;
    }
    nodes.push(text.slice(cursor, limit));
    if (more || text.length > Math.max(cursor, limit)) nodes.push('...');
    return <>{nodes}</>;
}

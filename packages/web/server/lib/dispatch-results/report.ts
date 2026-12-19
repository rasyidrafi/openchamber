export const REPORT_STATES = ['done', 'waiting', 'needs-decision', 'failed'] as const;

export type SessionReportState = (typeof REPORT_STATES)[number];

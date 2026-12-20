import { z } from 'zod';
import { asNonEmptyString } from '../shared/guards.js';
import type { PlanLinks, NoteOrigin, PlanSessions, ProjectNote, ProjectTodo, StoredAttachment, StoredContext, StoredPlan } from './contracts.js';
import {
  isNoteInput, isTodoInput, isPlanInput, isOriginInput, isSessionInput, isSessionMapInput, isText, isTimestamp, isNoteSource, PROJECT_NOTE_BODY_MAX_LENGTH, PROJECT_NOTE_MAX_ITEMS, PROJECT_TODO_TEXT_MAX_LENGTH, PROJECT_PLAN_TITLE_MAX_LENGTH, PROJECT_TODO_MAX_ITEMS, PROJECT_PLAN_MAX_ITEMS, PLAN_FILE_PATTERN,
  ASSET_ID_PATTERN, ASSET_SHA256_PATTERN, ASSET_MIME_EXTENSIONS, ASSET_MAX_COUNT,
} from './contracts.js';

export const withoutKey = <T extends object>(record: T, key: keyof T): T => {
  if (!Object.prototype.hasOwnProperty.call(record, key)) return record;
  const next = { ...record };
  delete next[key];
  return next;
};

export const withLinks = <T extends object>(record: T, { planId, dependsOn }: { planId?: string | null | undefined; dependsOn?: string[] | undefined }): T & PlanLinks => {
  let next: T & PlanLinks = record;
  if (planId !== undefined) next = planId === null ? withoutKey(next, 'planId') : { ...next, planId };
  if (dependsOn !== undefined) next = dependsOn.length ? { ...next, dependsOn } : withoutKey(next, 'dependsOn');
  return next;
};

export const withoutRemovedDependencies = (previous: ProjectTodo[], next: ProjectTodo[]) => {
  const kept = new Set(next.map((todo) => todo.id));
  const removed = new Set(previous.map((todo) => todo.id).filter((id) => !kept.has(id)));
  if (removed.size === 0) return next;
  return next.map((todo) => (todo.dependsOn?.some((id) => removed.has(id))
    ? withLinks(todo, { dependsOn: todo.dependsOn.filter((id) => !removed.has(id)) })
    : todo));
};

export const withPlanUnlinked = <T extends StoredContext>(context: T, planId: string): T => {
  const linked = (entry: Pick<PlanLinks, 'planId'>) => entry.planId === planId;
  if (![...context.notes, ...context.todos].some(linked)) return context;
  return {
    ...context,
    notes: context.notes.map((note) => (linked(note) ? withLinks(note, { planId: null }) : note)),
    todos: context.todos.map((todo) => (linked(todo) ? withLinks(todo, { planId: null, dependsOn: [] }) : todo)),
  };
};

export const optionalTextInput = z.string().optional();
export const completedInput = z.boolean();
export const planIdInput = z.string().trim().min(1).nullable().optional();
export const dependsOnInput = z.array(z.string().trim().min(1)).optional();

export const clampLength = (value: string, maxLength: number) => value.length > maxLength ? value.slice(0, maxLength) : value;

const ASSET_REFERENCE_PATTERN = /oc-(?:note-)?asset:\/\/([A-Za-z0-9][A-Za-z0-9_-]*)/g;

export const assetReferencesInBody = (body: string): string[] => {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const match of body.matchAll(ASSET_REFERENCE_PATTERN)) {
    const id = match[1] ?? '';
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
};

export const sanitizeAttachmentFilename = (value: string): string => {
  const base = [...value].map((char) => { const code = char.codePointAt(0) ?? 32; return code < 32 || code === 127 ? ' ' : char; }).join('').trim();
  const name = [...base].slice(0, 255).join('').trim();
  return name && name !== '.' && name !== '..' ? name : '';
};

const storedAttachmentSchema = z.object({
  id: z.string(),
  filename: z.string(),
  mime: z.string(),
  size: z.number(),
  sha256: z.string(),
  createdAt: z.number().optional(),
}).passthrough();

export const attachmentInput = z.unknown().transform((value): StoredAttachment[] => {
  if (!Array.isArray(value)) return [];
  const result: StoredAttachment[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (result.length >= ASSET_MAX_COUNT) break;
    const parsed = storedAttachmentSchema.safeParse(entry);
    if (!parsed.success) continue;
    const input = parsed.data;
    const filename = sanitizeAttachmentFilename(input.filename);
    const mime = input.mime.trim().toLowerCase().split(';', 1)[0]?.trim() ?? '';
    const size = Number.isFinite(input.size) && input.size >= 0 ? Math.trunc(input.size) : null;
    const sha256 = rawSha256Of(input.sha256);
    if (!ASSET_ID_PATTERN.test(input.id) || seen.has(input.id)) continue;
    if (!filename || !(mime in ASSET_MIME_EXTENSIONS) || size === null || !sha256) continue;
    seen.add(input.id);
    result.push({
      id: input.id,
      filename,
      mime,
      size,
      sha256,
      createdAt: input.createdAt !== undefined && isTimestamp(input.createdAt) ? input.createdAt : 0,
    });
  }
  return result;
});

const rawSha256Of = (value: string): string | null => {
  const sha256 = value.trim().toLowerCase();
  return ASSET_SHA256_PATTERN.test(sha256) ? sha256 : null;
};

export const withAttachments = <T extends object>(record: T, attachments: StoredAttachment[] | undefined): T & { attachments?: StoredAttachment[] } => {
  if (!attachments?.length) return record;
  return { ...record, attachments };
};

export const noteOriginInput = z.unknown().transform((value): NoteOrigin | null => {
  if (!isOriginInput(value)) return null;
  const sessionId = asNonEmptyString(value.sessionId);
  const messageId = asNonEmptyString(value.messageId);
  if (!sessionId) return null;
  return messageId ? { sessionId, messageId } : { sessionId };
});

export const notesInput = z.tuple([z.unknown(), z.number()]).transform(([value, now]): ProjectNote[] => {
  if (isText(value)) {
    const body = clampLength(value, PROJECT_NOTE_BODY_MAX_LENGTH).trim();
    if (!body) return [];
    return [{
      id: `note_legacy_${now}`,
      body,
      createdAt: now,
      updatedAt: now,
      source: 'manual',
      pinned: false,
    }];
  }

  if (!Array.isArray(value)) return [];

  const result: ProjectNote[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (result.length >= PROJECT_NOTE_MAX_ITEMS) break;
    if (!isNoteInput(entry)) continue;
    const id = asNonEmptyString(entry.id);
    const body = clampLength(isText(entry.body) ? entry.body : '', PROJECT_NOTE_BODY_MAX_LENGTH).trim();
    if (!id || !body || seen.has(id)) continue;
    seen.add(id);

    const createdAt = isTimestamp(entry.createdAt) ? entry.createdAt : now;
    const origin = noteOriginInput.parse(entry.origin);
    const note: ProjectNote = {
      id,
      body,
      createdAt,
      updatedAt: isTimestamp(entry.updatedAt) ? entry.updatedAt : createdAt,
      source: isNoteSource(entry.source) ? entry.source : 'manual',
      pinned: entry.pinned === true,
    };
    if (origin) note.origin = origin;
    const attachments = attachmentInput.parse(entry.attachments);
    result.push(withAttachments(withLinks(note, { planId: asNonEmptyString(entry.planId) }), attachments.length ? attachments : undefined));
  }

  return result.sort((a, b) => b.createdAt - a.createdAt);
});

export const todosInput = z.tuple([z.unknown(), z.number()]).transform(([value, now]): ProjectTodo[] => {
  if (!Array.isArray(value)) return [];
  const result: ProjectTodo[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (result.length >= PROJECT_TODO_MAX_ITEMS) break;
    if (!isTodoInput(entry)) continue;
    const id = asNonEmptyString(entry.id);
    const text = clampLength(asNonEmptyString(entry.text) || '', PROJECT_TODO_TEXT_MAX_LENGTH);
    if (!id || !text || seen.has(id)) continue;
    seen.add(id);
    const dependsOn = Array.isArray(entry.dependsOn)
      ? [...new Set(entry.dependsOn.map(asNonEmptyString).filter((id) => id !== null))]
      : [];
    result.push(withLinks({
      id,
      text,
      completed: entry.completed === true,
      createdAt: isTimestamp(entry.createdAt) ? entry.createdAt : now,
    }, { planId: asNonEmptyString(entry.planId), dependsOn }));
  }
  return result;
});

export const planTitleInput = z.unknown().transform((value) => clampLength(asNonEmptyString(value) || '', PROJECT_PLAN_TITLE_MAX_LENGTH));

export const parsePlanMarkdown = (raw: string) => {
  const normalized = raw.replace(/\r\n?/g, '\n');
  const match = normalized.match(/^\s*#\s+(.+?)\s*(?:\n+|$)/);
  if (match) {
    return {
      title: planTitleInput.parse(match[1]) || 'Plan',
      body: normalized.slice(match[0].length).replace(/^\n+/, ''),
    };
  }
  const firstLine = normalized.split('\n').map((line) => line.trim()).find(Boolean) || 'Plan';
  return {
    title: planTitleInput.parse(firstLine.replace(/^#+\s*/, '')) || 'Plan',
    body: normalized.trim(),
  };
};

export const formatPlanMarkdown = (title: string, body: string) => {
  const normalizedTitle = planTitleInput.parse(title) || 'Plan';
  const normalizedBody = body.trim();
  return normalizedBody ? `# ${normalizedTitle}\n\n${normalizedBody}` : `# ${normalizedTitle}\n`;
};

export const slugifyPlanTitle = (value: string) => {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[`*_#>[\](){}.!?,:;"']/g, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || 'plan';
};

export const planLinksInput = z.tuple([z.unknown(), z.number()]).transform(([value, now]): StoredPlan[] => {
  if (!Array.isArray(value)) return [];
  const result: StoredPlan[] = [];
  const seenIds = new Set<string>();
  const seenFiles = new Set<string>();
  for (const entry of value) {
    if (result.length >= PROJECT_PLAN_MAX_ITEMS) break;
    if (!isPlanInput(entry)) continue;
    const id = asNonEmptyString(entry.id);
    const file = asNonEmptyString(entry.file);
    if (!id || !file || !PLAN_FILE_PATTERN.test(file)) continue;
    const shared = entry.shared === true;
    const fileKey = `${shared ? 'shared' : 'personal'}/${file}`;
    if (seenIds.has(id) || seenFiles.has(fileKey)) continue;
    seenIds.add(id);
    seenFiles.add(fileKey);
    const plan: StoredPlan = {
      id,
      file,
      title: planTitleInput.parse(entry.title) || 'Plan',
      createdAt: isTimestamp(entry.createdAt) ? entry.createdAt : now,
      pinned: entry.pinned === true,
      shared,
    };
    if (isTimestamp(entry.updatedAt)) plan.updatedAt = entry.updatedAt;
    const attachments = attachmentInput.parse(entry.attachments);
    result.push(attachments.length ? { ...plan, attachments } : plan);
  }
  return result.sort((a, b) => b.createdAt - a.createdAt);
});

export const planSessionsInput = z.unknown().transform((value): PlanSessions => {
  if (!isSessionMapInput(value)) return {};
  const result: PlanSessions = {};
  const entries: [string, unknown][] = Object.entries(value);
  for (const [planId, entry] of entries.slice(0, PROJECT_PLAN_MAX_ITEMS)) {
    if (!asNonEmptyString(planId) || !isSessionInput(entry)) continue;
    const sessionId = asNonEmptyString(entry.sessionId);
    if (!sessionId) continue;
    result[planId] = {
      sessionId,
      linkedAt: isTimestamp(entry.linkedAt) ? entry.linkedAt : 0,
    };
  }
  return result;
});

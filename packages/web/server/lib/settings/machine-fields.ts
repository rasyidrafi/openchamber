import { z } from 'zod';
import express from 'express';
import { isEnterpriseMode } from '../enterprise-mode.js';
import { outboundProxyUrlSchema, supportsOutboundProxySetting } from '../outbound-proxy.js';
import { settingsSurfaceOf } from './settings-files.js';
import type { Application } from '../shared/http-contracts.js';
import type { createSettingsRuntime } from './settings-runtime.js';
import type { SettingsDocument } from './settings-helpers.js';

const text = z.string().trim().max(256).default('');
const on = z.boolean().default(true);
const off = z.boolean().default(false);
const shell = z.enum(['auto', 'bash', 'zsh', 'sh', 'fish', 'pwsh', 'powershell', 'cmd', 'dash', 'ksh', 'nu']);
const general = z.object({
  terminalShell: shell.default('auto'), terminalLoginShells: z.array(shell).default([]),
  opencodeBinary: z.string().trim().max(4096).default(''), useGlobalOpenCodeService: off,
  outboundProxyUrl: outboundProxyUrlSchema.default(''),
  agentControlToolEnabled: on, agentScheduleToolEnabled: on, agentWebToolEnabled: on,
  agentTerminalToolEnabled: off, agentActionsToolEnabled: off, agentRenderToolEnabled: on,
  agentImageToolEnabled: off, agentNotifyToolEnabled: off, agentUsageToolEnabled: off,
  agentKnowledgeToolEnabled: on, agentMemoryToolEnabled: off, agentSecretToolEnabled: on,
  agentWorkflowToolEnabled: off, agentMemoryDreamingEnabled: off, leadsAutoCompact: on, showOpenCodeUpdateNotifications: on,
});
const sessions = z.object({
  defaultModel: text, defaultVariant: text, defaultAgent: text,
  titleModelOverride: text, titleModelVariant: text,
  chatsDefaultModel: text, chatsDefaultVariant: text, chatsDefaultAgent: text,
  smallModelUseDefault: on, smallModelOverride: text, smallModelVariant: text,
  walkthroughModelOverride: text, walkthroughModelVariant: text, fallbackModel: text, fallbackVariant: text,
  sessionCostAlertsEnabled: off, sessionCostWarnThreshold: z.number().positive().default(5),
  sessionCostCriticalThreshold: z.number().positive().default(20),
  autoDeleteEnabled: off, autoDeleteAfterDays: z.number().int().min(1).max(365).default(30),
  sessionRetentionAction: z.enum(['archive', 'delete']).default('archive'),
  sessionRetentionOnlyArchived: off, sessionRetentionIncludeInWork: off,
  worktreeArchiveOnDoneEnabled: off, mergedWorktreeCleanupEnabled: off,
});
const voice = z.object({
  sttProvider: z.enum(['local', 'openai-compatible', 'opencode']).default('local'),
  sttOpencodeModel: text, sttLocalModel: text, sttLanguage: z.string().max(64).default(''),
  sttModel: z.string().max(256).default('deepdml/faster-whisper-large-v3-turbo-ct2'),
  voiceProvider: z.enum(['browser', 'say', 'local', 'openai', 'openai-compatible', 'opencode']).default('browser'),
  openaiVoice: z.string().max(256).default('nova'), openaiCompatibleTtsModel: z.string().max(256).default('kokoro'),
  openaiCompatibleVoice: z.string().max(256).default('af_sky'), opencodeTtsModel: text, opencodeTtsVoice: text,
  localTtsModelId: z.string().max(256).default('kokoro-v1_0'), localTtsVoiceId: z.number().int().nonnegative().default(3),
});
const address = z.string().trim().max(2048).refine(value => {
  if (!value) return true;
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
}).default('');
const connections = z.object({ sttServerUrl: address, openaiCompatibleUrl: address });
const groups = { general, sessions, voice, connections, chat: z.object({ messageSearchEnabled: on }) };
const edit = z.strictObject({ field: z.string(), value: z.union([z.boolean(), z.string(), z.number()]), expected: z.union([z.boolean(), z.string(), z.number()]), shell: shell.optional() });
const variants = new Map([['defaultModel', 'defaultVariant'], ['chatsDefaultModel', 'chatsDefaultVariant'], ['smallModelOverride', 'smallModelVariant'], ['walkthroughModelOverride', 'walkthroughModelVariant'], ['fallbackModel', 'fallbackVariant'], ['titleModelOverride', 'titleModelVariant']]);

function view(area: keyof typeof groups, settings: SettingsDocument) {
  if (area !== 'general') return groups[area].parse(settings);
  const { terminalLoginShells, ...fields } = general.parse(settings);
  return { ...fields, terminalLogin: terminalLoginShells.includes(fields.terminalShell) };
}

class Conflict extends Error {}

function fieldValue(fields: ReturnType<typeof view>, field: string) {
  const entry = Object.entries(fields).find(([key]) => key === field);
  if (!entry) throw new TypeError();
  return entry[1];
}

export function registerMachineFields(app: Application, storage: Pick<ReturnType<typeof createSettingsRuntime>, 'readSettingsFromDiskMigrated' | 'persistResolvedSettings'>) {
  for (const area of ['general', 'sessions', 'voice', 'connections', 'chat'] as const) {
    const path = `/api/config/machine-fields/${area}`;
    app.get(path, async (_req, res) => {
      res.set('Cache-Control', 'no-store');
      if (isEnterpriseMode() && area === 'connections') return res.sendStatus(403);
      try {
        const settings = await storage.readSettingsFromDiskMigrated();
        if (!settings) return res.sendStatus(503);
        return res.json({ area, fields: view(area, settings), locked: isEnterpriseMode() && (area === 'general' || area === 'voice') });
      } catch { return res.sendStatus(500); }
    });
    app.put(path, express.json({ limit: '32kb' }), async (req, res) => {
      if (isEnterpriseMode() && ['general', 'voice', 'connections'].includes(area)) return res.sendStatus(403);
      const parsed = edit.safeParse(req.body);
      if (!parsed.success) return res.sendStatus(400);
      const { field, value, expected, shell: selected } = parsed.data;
      if (field === 'outboundProxyUrl' && (!supportsOutboundProxySetting() || ['mobile', 'vscode'].includes(settingsSurfaceOf(req) ?? ''))) return res.sendStatus(403);
      try {
        const saved = await storage.persistResolvedSettings(current => {
          const fields = view(area, current);
          const actual = fieldValue(fields, field);
          if (actual === value) return {};
          if (actual !== expected) throw new Conflict();
          if (field === 'terminalLogin') {
            const { terminalShell, terminalLoginShells } = general.parse(current);
            if (selected !== terminalShell) throw new Conflict();
            return { terminalLoginShells: z.boolean().parse(value) ? [...terminalLoginShells, terminalShell] : terminalLoginShells.filter(item => item !== terminalShell) };
          }
          const next = view(area, { ...current, [field]: value });
          if ('sessionCostWarnThreshold' in next && next.sessionCostWarnThreshold >= next.sessionCostCriticalThreshold) throw new TypeError();
          if (field === 'sessionRetentionAction' && value === 'archive' && current.sessionRetentionOnlyArchived) throw new TypeError();
          const variant = variants.get(field);
          return { [field]: fieldValue(next, field), ...(variant && { [variant]: '' }),
            ...(field === 'sessionRetentionOnlyArchived' && value && { sessionRetentionAction: 'delete' }) };
        });
        const fields = view(area, saved);
        if (fieldValue(fields, field) !== value) return res.sendStatus(409);
        return res.json({ area, fields, locked: false });
      } catch (error) {
        return res.sendStatus(error instanceof Conflict ? 409 : error instanceof z.ZodError || error instanceof TypeError ? 400 : 500);
      }
    });
  }
}

import { describe, expect, it } from 'vitest';
import { compactWireCall, gateCompactControlTools } from './compact-control.js';

describe('compact control tool adapter', () => {
  it('passes the voice task token through the lead publication tool', () => {
    expect(compactWireCall('openchamber_lead', { action: 'lead.publish', messageId: '00000000-0000-4000-8000-000000000001' }))
      .toMatchObject({ input: { action: 'lead.publish', messageId: '00000000-0000-4000-8000-000000000001' } });
  });
  it('passes the peers filter to session.list', () => {
    expect(compactWireCall('openchamber', { action: 'session.list', filters: { peers: 'true' } }))
      .toMatchObject({ input: { action: 'session.list', peers: true } });
  });
  it('flattens grouped fields and normalizes their boolean strings', () => {
    const result = compactWireCall('openchamber', {
      action: 'session.create',
      prompt: 'Fix it',
      worktree: 'fix',
      options: { goal: 'true', returnResult: 'false', title: 'Fix' },
      placement: { setUpstream: 'true' },
      filters: undefined,
    });
    expect(result.error).toBeUndefined();
    expect(result.remapAction).toBeUndefined();
    expect(result.tool).toBe('openchamber');
    expect(result.input).toEqual({
      action: 'session.create',
      prompt: 'Fix it',
      worktree: 'fix',
      goal: true,
      returnResult: false,
      title: 'Fix',
      setUpstream: true,
    });
  });

  it('rejects unknown grouped fields and conflicting duplicates', () => {
    expect(compactWireCall('openchamber', { action: 'session.create', placement: { worktree: 'x' } }).error)
      .toContain('placement has no field "worktree"');
    expect(compactWireCall('openchamber', { action: 'session.create', goal: true, options: { goal: true } }).error)
      .toContain('given both at the top level and inside options');
  });

  it('maps session.workState to track and markDone', () => {
    expect(compactWireCall('openchamber', { action: 'session.workState', sessionId: 'ses_1', inWork: true }))
      .toMatchObject({ remapAction: true, input: { action: 'session.track', sessionId: 'ses_1' } });
    expect(compactWireCall('openchamber', { action: 'session.workState', sessionId: 'ses_1', inWork: false }))
      .toMatchObject({ remapAction: true, input: { action: 'session.markDone', sessionId: 'ses_1' } });
    expect(compactWireCall('openchamber', { action: 'session.workState' }).error).toContain('inWork');
  });

  it('merges session.link/remove into link and unlink', () => {
    const added = compactWireCall('openchamber', { action: 'session.link', link: { url: 'https://example.test/1', title: 'PR', kind: 'change' } });
    expect(added.input.action).toBe('session.link');
    expect(added.remapAction).toBeFalsy();

    const removed = compactWireCall('openchamber', { action: 'session.link', remove: true, link: { url: 'https://example.test/1' } });
    expect(removed).toMatchObject({ remapAction: true, input: { action: 'session.unlink', link: { url: 'https://example.test/1' } } });
    expect(removed.input).not.toHaveProperty('remove');
  });

  it('lists waits and folders when the selector is omitted', () => {
    expect(compactWireCall('openchamber', { action: 'wait.start' }))
      .toMatchObject({ remapAction: true, input: { action: 'wait.list' } });
    expect(compactWireCall('openchamber', { action: 'wait.start', source: 'timer', args: { minutes: 5 } }))
      .toMatchObject({ input: { action: 'wait.start', source: 'timer', args: { minutes: 5 } } });
    expect(compactWireCall('openchamber', { action: 'wait.start', args: { minutes: 5 } }).error).toContain('needs source');

    expect(compactWireCall('openchamber', { action: 'folder.move', projectId: 'project-1', sessionId: 'ses_1' }))
      .toMatchObject({ remapAction: true, input: { action: 'folder.list', projectId: 'project-1' } });
    expect(compactWireCall('openchamber', { action: 'folder.move', projectId: 'project-1', folder: null }))
      .toMatchObject({ input: { action: 'folder.move', projectId: 'project-1', folder: null } });
  });

  it('moves quota watches to the usage tool while keeping its read action', () => {
    const watched = compactWireCall('openchamber_usage', {
      action: 'usage.watch', providerId: 'claude', window: '5h', remainingPercent: 10, minutes: 15, watchId: 'watch_1',
    });
    expect(watched).toMatchObject({
      tool: 'openchamber',
      remapAction: true,
      input: { action: 'watch.start', mode: 'quota', providerId: 'claude', window: '5h', remainingPercent: 10, minutes: 15, watchId: 'watch_1' },
    });
    expect(compactWireCall('openchamber_usage', { action: 'usage.watch', providerId: 'claude', window: '5h' }).error)
      .toContain('reset:true or remainingPercent');
    expect(compactWireCall('openchamber_usage', { action: 'usage.read', providerId: 'claude' }))
      .toMatchObject({ tool: 'openchamber_usage', input: { action: 'usage.read', providerId: 'claude' } });
  });

  it('gates lead and squad tools by session metadata', async () => {
    const gate = async (session) => {
      const draft = { sessionID: 'ses_1', tools: { openchamber: {}, openchamber_lead: {}, openchamber_squad: {} } };
      gateCompactControlTools(draft, session);
      return Object.keys(draft.tools);
    };
    await expect(gate({ metadata: { openchamber: { lead: { at: 1 } } }, parentID: null })).resolves.toEqual(['openchamber', 'openchamber_lead', 'openchamber_squad']);
    await expect(gate({ metadata: {}, parentID: null })).resolves.toEqual(['openchamber', 'openchamber_squad']);
    await expect(gate({ metadata: {}, parentID: 'ses_parent' })).resolves.toEqual(['openchamber']);
    await expect(gate({ metadata: { openchamber: { kind: 'workflow-agent', poolId: 'pool_run' } }, parentID: 'ses_parent' })).resolves.toEqual(['openchamber', 'openchamber_squad']);
    await expect(gate({ metadata: { openchamber: { kind: 'workflow-agent' } }, parentID: 'ses_parent' })).resolves.toEqual(['openchamber']);
    await expect(gate({ data: { metadata: { openchamber: { kind: 'workflow-agent', poolId: 'pool_run' } }, parentID: 'ses_parent' } })).resolves.toEqual(['openchamber', 'openchamber_squad']);
  });
});

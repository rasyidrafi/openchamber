// Run against an isolated web dev instance: OPENCHAMBER_TEST_UI_URL=http://localhost:5173 node --test packages/ui/tests/settings-library-back.browser.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CdpClient, evaluateValue, findPageTarget, launchChrome, reservePort, resolveChrome, wait } from '../../../scripts/perf/cdp.mjs';

const uiUrl = process.env.OPENCHAMBER_TEST_UI_URL;
const skill = { name: 'fixture-skill', scope: 'user', source: 'opencode', path: '/fixture/fixture-skill/SKILL.md', description: 'Fixture skill' };
const projectPath = '/fixture-project';
const projectId = `path_${Buffer.from(projectPath).toString('base64url')}`;
const project = { id: projectId, path: projectPath, label: 'Fixture project' };
const repository = 'https://example.invalid/fixture';
const fixtures = {
  '/auth/session': { authenticated: true, disabled: true },
  '/auth/passkey/status': { enabled: false, hasPasskeys: false, passkeyCount: 0, rpID: null },
  '/api/config/settings': { projects: [project], activeProjectId: null },
  '/api/session': { data: [], cursor: { previous: null, next: null }, nodes: [{ id: 'abcd0000abcd', name: 'Fixture environment', state: 'complete', reach: 'online', projects: [
    { directory: '/nodes/abcd0000abcd/project', path: '/project', identity: repository, prefix: '' },
  ] }] },
  [`/api/projects/${projectId}/identity`]: { identity: { kind: 'git', id: projectId, remote: { name: 'origin', url: repository }, subpath: '' }, sharedWith: [] },
  '/api/config/skills': { skills: [skill] },
  '/api/config/skills/fixture-skill': { sources: { md: { ...skill, exists: true, instructions: 'Fixture instructions', disableModelInvocation: false, supportingFiles: [] } } },
  '/api/config/snippets': [{ name: 'fixture-snippet', source: 'global' }],
  '/api/config/snippets/fixture-snippet/fields': { status: 'ok', revision: '0'.repeat(64), name: 'fixture-snippet', content: 'Fixture snippet body', description: '', aliases: [], metadataWritable: true, filePath: '/fixture/fixture-snippet.md' },
};

test('mobile Settings Back follows the Library page layout under All environments', {
  skip: !uiUrl && 'Set OPENCHAMBER_TEST_UI_URL to the isolated web dev instance',
  timeout: 180_000,
}, async () => {
  const profileDir = mkdtempSync(join(tmpdir(), 'settings-library-back-'));
  let chrome;
  let cdp;
  try {
    const port = await reservePort();
    chrome = launchChrome({ chrome: resolveChrome(process.env.OPENCHAMBER_TEST_CHROME), profileDir, port, headless: true });
    cdp = new CdpClient((await findPageTarget(port)).webSocketDebuggerUrl);
    await cdp.connect();
    cdp.on('Fetch.requestPaused', ({ requestId, request }) => {
      const fixture = request.method === 'GET' ? fixtures[new URL(request.url).pathname] : undefined;
      void (fixture ? cdp.send('Fetch.fulfillRequest', {
        requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify(fixture)).toString('base64'),
      }) : cdp.send('Fetch.continueRequest', { requestId })).catch(() => {});
    });
    await cdp.send('Fetch.enable', { patterns: Object.keys(fixtures).map((path) => ({ urlPattern: `*${path}*` })) });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await cdp.send('Page.navigate', { url: new URL('/mobile.html?settings=home', uiUrl).href });

    const read = (expression) => evaluateValue(cdp, expression);
    const until = async (expression, timeout = 30_000) => {
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        const value = await read(expression).catch(() => null);
        if (value) return value;
        await wait(50);
      }
      assert.fail(`Expected ${expression}. Settings text: ${await read(`document.querySelector('[data-settings-view]')?.innerText ?? '(Settings did not open)'`)}`);
    };
    const tap = async (target, allowDisabled = false) => {
      const point = await until(`(() => {
        const element = ${target};
        if (!element?.getClientRects().length || (!${allowDisabled} && element.disabled)) return null;
        element.scrollIntoView({ block: 'nearest' });
        const { x, y, width, height } = element.getBoundingClientRect();
        const point = { x: x + width / 2, y: y + height / 2 };
        return element.contains(document.elementFromPoint(point.x, point.y)) ? point : null;
      })()`);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await wait(40);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const byText = (selector, text) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.innerText.trim() === ${JSON.stringify(text)} && e.getClientRects().length)`;
    const action = (label) => `document.querySelector('[data-settings-view] button[aria-label="${label}"]')`;
    const nav = `document.querySelector('[data-settings-search]')`;
    const environment = action('Environment');
    const projectPicker = action('Project');
    const expectBulk = () => until(`${environment}?.textContent.includes('All environments')`);

    await until(`!!${nav}`, 90_000);
    await tap(byText('[data-settings-view] button', 'Skills'));
    await tap(environment);
    await tap(byText('[role="option"]', 'All environments'));

    for (const [page, item, detail] of [
      ['Skills', 'fixture-skill', 'Fixture instructions'],
      ['Snippets', '#fixture-snippet', 'Fixture snippet body'],
    ]) {
      if (page === 'Snippets') {
        await tap(byText('[data-settings-view] button', page));
        if (!(await read(`${projectPicker}?.textContent.includes('All projects')`))) {
          await tap(projectPicker);
          await tap(byText('[role="option"]', 'All projects'));
        }
      }
      await expectBulk();
      const row = byText('[data-settings-view] button', item);
      await tap(row);
      await until(`document.body.innerText.includes(${JSON.stringify(detail)}) || [...document.querySelectorAll('textarea')].some(e => e.value === ${JSON.stringify(detail)})`);
      if (page === 'Snippets') {
        const editor = `document.querySelector('[data-settings-view] textarea[aria-label="Content"]')`;
        const draft = 'Unsaved fixture draft';
        await tap(editor);
        await read(`${editor}.select()`);
        await cdp.send('Input.insertText', { text: draft });
        await until(`${editor}?.value === ${JSON.stringify(draft)} && ${action('Back')}?.disabled`);
        await tap(action('Back'), true);
        assert.equal(await read(`${editor}?.value`), draft, 'Toolbar Back preserves the draft');
        assert.equal(await read(`new Promise(resolve => {
          window.addEventListener('popstate', () => requestAnimationFrame(() => resolve(true)), { once: true });
          setTimeout(() => resolve(false), 3000);
          history.back();
        })`), true, 'Browser Back traverses history');
        assert.equal(await read(`${editor}?.value`), draft, 'Browser Back preserves the draft');
        await tap(byText('[data-settings-view] button', 'Cancel'));
        await until(`${editor}?.value === ${JSON.stringify(detail)} && !${action('Back')}?.disabled`);
      }
      await tap(`${action('Back')} ?? ${action('Back to settings')}`);
      await until(`!!(${row}) || !!${nav}`);
      assert.ok(await read(`!!(${row}) && !${nav}`), `First Back should return to the ${page} list`);
      await expectBulk();
      if (page === 'Snippets') {
        await tap(row);
        await until(`document.querySelector('[data-settings-view] textarea')?.value === ${JSON.stringify(detail)}`);
        await tap(projectPicker);
        await tap(byText('[role="option"]', project.label));
        await until(`${projectPicker}?.textContent.includes(${JSON.stringify(project.label)})`);
        assert.ok(await read(`!!${action('Back to settings')} && !document.querySelector('[data-settings-view] textarea')`), 'Changing Project returns from a clean detail to the Snippets list');
        await until(`!!(${row})`);
      }
      await tap(action('Back to settings'));
      await until(`!!${nav}`);
    }

    await tap(byText('[data-settings-view] button', 'Skills catalog'));
    await expectBulk();
    await tap(action('Back to settings'));
    await until(`!!${nav}`);
  } finally {
    cdp?.close();
    chrome?.kill();
    await wait(400);
    rmSync(profileDir, { recursive: true, force: true });
  }
});

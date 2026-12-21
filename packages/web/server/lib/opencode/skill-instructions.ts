import fs from 'node:fs';
import path from 'node:path';
import { isRecord } from '../shared/guards.js';
import { writeFileAtomic } from './atomic-write.js';
import { parseMdContent } from './markdown-files.js';
import { isMap, parseDocument } from 'yaml';
import { z } from 'zod';
import { SKILL_INSTALLATION_MARKER } from '../skills-catalog/installed-skill-files.js';

const DISABLE = 'disable-model-invocation';
const AUTOINVOKE = 'opencode/autoinvoke';
const booleans = new Map([
  ['true', true], ['yes', true], ['on', true], ['1', true],
  ['false', false], ['no', false], ['off', false], ['0', false],
]);
const booleanField = z.union([z.string(), z.number(), z.boolean()])
  .transform((value) => booleans.get(String(value).trim().toLowerCase()))
  .catch(undefined);

export function isModelInvocationDisabled(frontmatter: { metadata?: unknown; 'disable-model-invocation'?: unknown }) {
  const auto = isRecord(frontmatter.metadata) ? booleanField.parse(frontmatter.metadata[AUTOINVOKE]) : undefined;
  return auto === undefined ? booleanField.parse(frontmatter[DISABLE]) === true : !auto;
}

export type SkillFieldChange =
  | { field: 'instructions' | 'description'; expected: string; value: string }
  | { field: 'supporting'; path: string; expected: string; value: string }
  | { field: 'manual'; expected: boolean; value: boolean };

function exactSupportingPath(skillPath: string, relative: string) {
  if (!relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.split(/[/\\]/).some((part) =>
    !part || part === '.' || part === '..' || part === 'SKILL.md' || part === SKILL_INSTALLATION_MARKER)) return null;
  const file = path.resolve(path.dirname(skillPath), relative);
  return fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() && fs.realpathSync(file) === file ? file : null;
}

export function readExactSkillSupportingFile(skillPath: string, relative: string) {
  const file = exactSupportingPath(skillPath, relative);
  if (!file) return null;
  const bytes = fs.readFileSync(file);
  const text = bytes.toString('utf8');
  return !text.includes('\0') && Buffer.from(text).equals(bytes) ? text : null;
}

export function writeSkillField(skillName: string, targetPath: string, change: SkillFieldChange) {
  if (path.resolve(targetPath) !== targetPath || path.basename(targetPath) !== 'SKILL.md') return false;
  const file = fs.lstatSync(targetPath, { throwIfNoEntry: false });
  if (!file?.isFile() || fs.realpathSync(targetPath) !== targetPath) return false;

  const raw = fs.readFileSync(targetPath, 'utf8');
  const { frontmatter, body } = parseMdContent(raw, targetPath);
  if (!isRecord(frontmatter) || frontmatter.name !== skillName) return false;
  if (change.field === 'supporting') {
    const file = exactSupportingPath(targetPath, change.path);
    if (!file || readExactSkillSupportingFile(targetPath, change.path) !== change.expected) return false;
    if (change.value !== change.expected) writeFileAtomic(file, change.value, { requireAtomic: true });
    return true;
  }
  const prefix = raw.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0];
  if (!prefix) return false;
  const rest = raw.slice(prefix.length);
  if (change.field !== 'instructions') {
    const view = change.field === 'description' ? (frontmatter.description || '') : isModelInvocationDisabled(frontmatter);
    if (view !== change.expected) return false;
    if (view === change.value) return true;
    const parts = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))$/.exec(prefix);
    if (!parts) return false;
    const [, opening = '', frontmatterText = '', closing = ''] = parts;
    const document = parseDocument(frontmatterText);
    if (document.errors.length || !isMap(document.contents)) return false;
    if (change.field === 'description') document.set('description', change.value);
    else {
      const metadata = document.get('metadata', true);
      if (metadata !== undefined && !isMap(metadata)) return false;
      if (change.value) {
        document.set(DISABLE, true);
        document.setIn(['metadata', AUTOINVOKE], false);
      } else {
        document.delete(DISABLE);
        document.deleteIn(['metadata', AUTOINVOKE]);
        if (isMap(metadata) && metadata.items.length === 0) document.delete('metadata');
      }
    }
    const yaml = document.toString().trimEnd();
    const rendered = opening.endsWith('\r\n') ? yaml.replace(/\r?\n/g, '\r\n') : yaml;
    writeFileAtomic(targetPath, `${opening}${rendered}${closing}${rest}`, { requireAtomic: true });
    return true;
  }
  if (body !== change.expected) return false;
  if (body === change.value) return true;
  const leading = rest.match(/^\s*/)?.[0] ?? '';
  const trailing = rest.trim() ? rest.match(/\s*$/)?.[0] ?? '' : '';
  const separator = prefix.endsWith('\n') ? '' : prefix.includes('\r\n') ? '\r\n' : '\n';
  writeFileAtomic(targetPath, `${prefix}${separator}${leading}${change.value}${trailing}`, { requireAtomic: true });
  return true;
}

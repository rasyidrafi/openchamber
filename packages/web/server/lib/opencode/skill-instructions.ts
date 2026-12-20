import fs from 'node:fs';
import path from 'node:path';
import { isRecord } from '../shared/guards.js';
import { writeFileAtomic } from './atomic-write.js';
import { parseMdContent } from './markdown-files.js';

export function writeSkillInstructions(skillName: string, targetPath: string, expected: string, instructions: string) {
  if (path.resolve(targetPath) !== targetPath || path.basename(targetPath) !== 'SKILL.md') return false;
  const file = fs.lstatSync(targetPath, { throwIfNoEntry: false });
  if (!file?.isFile() || fs.realpathSync(targetPath) !== targetPath) return false;

  const raw = fs.readFileSync(targetPath, 'utf8');
  const { frontmatter, body } = parseMdContent(raw, targetPath);
  if (!isRecord(frontmatter) || frontmatter.name !== skillName || body !== expected) return false;
  const prefix = raw.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0];
  if (!prefix) return false;
  if (body === instructions) return true;
  const rest = raw.slice(prefix.length);
  const leading = rest.match(/^\s*/)?.[0] ?? '';
  const trailing = rest.trim() ? rest.match(/\s*$/)?.[0] ?? '' : '';
  const separator = prefix.endsWith('\n') ? '' : prefix.includes('\r\n') ? '\r\n' : '\n';
  writeFileAtomic(targetPath, `${prefix}${separator}${leading}${instructions}${trailing}`, { requireAtomic: true });
  return true;
}

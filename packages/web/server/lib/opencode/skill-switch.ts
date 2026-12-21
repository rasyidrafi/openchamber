import fs from 'node:fs';
import path from 'node:path';
import {
  AGENT_SCOPE,
  getFolderConfigPaths,
  getJsonWriteTarget,
  readConfigFile,
  readConfigLayers,
  realPathOrResolved,
  writeConfig,
} from './config-files.js';
import { writeSkillDisabled } from './config-v2.js';
import type { z } from 'zod';
import type { skillSwitchRequestSchema } from './config-v2.js';

export type SkillSwitchInput = z.infer<typeof skillSwitchRequestSchema> & { directory: string | null };

function isCanonicalTarget(file: string) {
  let existing = file;
  while (!fs.existsSync(existing) && path.dirname(existing) !== existing) existing = path.dirname(existing);
  return realPathOrResolved(existing) === existing;
}

export function setScopedSkillEnabled({ id, enabled, scope, directory, expectedDenyPath, validateOnly }: SkillSwitchInput & { expectedDenyPath?: string | undefined; validateOnly?: boolean | undefined }) {
  const { paths } = readConfigLayers(directory);
  const candidates = scope === 'project' ? [paths.projectPath] : [paths.userOverridePath, paths.userPath];
  const target = enabled ? expectedDenyPath : scope === 'project' ? paths.projectPath : paths.userPath;
  if (!target || !candidates.includes(target) || !isCanonicalTarget(target)) return { changed: [] };
  const config = readConfigFile(target);
  const changed = writeSkillDisabled(config, id, !enabled);
  if (changed && !validateOnly) writeConfig(config, target);
  return { changed: changed ? [target] : [] };
}

export function setSkillEnabled({ id, enabled, scope, directory }: SkillSwitchInput) {
  const layers = readConfigLayers(directory);

  if (!enabled) {
    const target = getJsonWriteTarget(layers, scope === 'project' ? AGENT_SCOPE.PROJECT : AGENT_SCOPE.USER);
    const changed = writeSkillDisabled(target.config, id, true);
    if (changed) writeConfig(target.config, target.path);
    return { changed: changed ? [target.path] : [] };
  }

  const { userPath, userOverridePath, customPath } = layers.paths;
  const files = [...new Set([customPath, userPath, userOverridePath, ...getFolderConfigPaths(directory)].filter(
    (filePath): filePath is string => Boolean(filePath),
  ))];
  const changed = [];
  for (const filePath of files) {
    let config;
    try {
      config = readConfigFile(filePath);
    } catch (error) {
      console.warn(`[skills] could not read ${filePath} to switch a skill on:`, error instanceof Error ? error.message : String(error));
      continue;
    }
    if (!writeSkillDisabled(config, id, false)) continue;
    writeConfig(config, filePath);
    changed.push(filePath);
  }
  return { changed };
}

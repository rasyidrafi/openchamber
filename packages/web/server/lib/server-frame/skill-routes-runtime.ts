import { SKILL_DIR, SKILL_SCOPE } from '../opencode/config-files.js';
import { deleteSkillSupportingFile, readSkillSupportingFile, writeSkillSupportingFile } from '../opencode/skill-files.js';
import { registerSkillRoutes } from '../opencode/skill-routes.js';
import { createSkill, deleteSkill, discoverSkills, getSkillSources, isManagedSkillPath, mergeDiscoveredSkills, renameSkill, updateSkill } from '../opencode/skills.js';
import type { Application } from '../shared/http-contracts.js';
import { getCacheKey, scanWithCache } from '../skills-catalog/cache.js';
import { getCuratedSkillsSources } from '../skills-catalog/curated-sources.js';
import { fetchGitHubRepoMetas } from '../skills-catalog/github-meta.js';
import { installSkillsFromRepository } from '../skills-catalog/install.js';
import { scanSkillsRepository } from '../skills-catalog/scan.js';
import { parseSkillRepoSource } from '../skills-catalog/source.js';

const skillServices = {
  SKILL_DIR,
  SKILL_SCOPE,
  getSkillSources,
  discoverSkills,
  mergeDiscoveredSkills,
  createSkill,
  updateSkill,
  deleteSkill,
  renameSkill,
  isManagedSkillPath,
  readSkillSupportingFile,
  writeSkillSupportingFile,
  deleteSkillSupportingFile,
  getCuratedSkillsSources,
  getCacheKey,
  scanWithCache,
  parseSkillRepoSource,
  scanSkillsRepository,
  installSkillsFromRepository,
  fetchGitHubRepoMetas,
};

export function registerRuntimeSkillRoutes(app: Application, dependencies: Omit<Parameters<typeof registerSkillRoutes>[1], keyof typeof skillServices>) {
  registerSkillRoutes(app, { ...dependencies, ...skillServices });
}

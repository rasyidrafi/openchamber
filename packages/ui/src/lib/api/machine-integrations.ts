import type { SourceControlAPI } from './types';
import type { TrackerAPI } from '../trackers/types';

export interface MachineIntegrationAPIs {
  sourceControl: SourceControlAPI;
  trackers?: TrackerAPI;
  machineIntegrations?: (machine: string) => { sourceControl: SourceControlAPI; trackers: TrackerAPI };
}

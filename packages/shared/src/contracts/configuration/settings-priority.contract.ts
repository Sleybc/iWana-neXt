import {
  SettingsPriorityEvaluation,
  SettingsPriorityKey,
  SettingsPriorityLevel,
  SettingsPrioritySource,
  SettingsPriorityState,
} from '../../enums/configuration/settings-priority.enum';
import { SettingsSectionKey } from '../../enums/configuration/settings-section-key.enum';

export interface SettingsPriorityItem {
  key: SettingsPriorityKey;
  level: SettingsPriorityLevel;
  sectionKey: SettingsSectionKey;
  targetPath: string;
}

export interface SettingsPriorityResponse {
  state: SettingsPriorityState;
  /** @deprecated Usar `items`; vale `items[0] ?? null`. */
  item: SettingsPriorityItem | null;
  /** Todos los motivos activos, en el orden de sus reglas. */
  items: SettingsPriorityItem[];
  evaluation: SettingsPriorityEvaluation;
  unknownSources: SettingsPrioritySource[];
}

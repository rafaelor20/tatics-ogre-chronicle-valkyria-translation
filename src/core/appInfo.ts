export interface WorkbenchInfo {
  readonly name: string;
  readonly targetGame: string;
  readonly targetMod: string;
  readonly defaultLocale: string;
}

export const WORKBENCH_INFO: WorkbenchInfo = {
  name: 'Tactics Ogre – Chronicle Valkyria Translation Workbench',
  targetGame: 'Tactics Ogre (SNES v1.2)',
  targetMod: 'Chronicle Valkyria 1.66 (TO_CV2_v166)',
  defaultLocale: 'en',
};

export function getWorkbenchInfo(): WorkbenchInfo {
  return WORKBENCH_INFO;
}

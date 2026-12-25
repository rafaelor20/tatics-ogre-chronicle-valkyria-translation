import path from 'node:path';
import { z } from 'zod';
import { openProject } from './projectService';
import type { Project } from './schemas';
import { readJsonFile, writeJsonAtomic } from './storage';

export const WORKBENCH_STATE_SCHEMA_VERSION = '1.0.0' as const;

export const WorkbenchStateSchema = z.object({
  schemaVersion: z.literal(WORKBENCH_STATE_SCHEMA_VERSION),
  lastOpenedProjectDir: z.string().min(1).nullable(),
  updatedAt: z.string().datetime(),
});

export type WorkbenchState = z.infer<typeof WorkbenchStateSchema>;

export interface ReopenedProjectResult {
  readonly projectDir: string;
  readonly project: Project;
}

function emptyWorkbenchState(): WorkbenchState {
  return {
    schemaVersion: WORKBENCH_STATE_SCHEMA_VERSION,
    lastOpenedProjectDir: null,
    updatedAt: new Date().toISOString(),
  };
}

export async function readWorkbenchState(
  stateFilePath: string,
): Promise<WorkbenchState> {
  try {
    return await readJsonFile(stateFilePath, WorkbenchStateSchema);
  } catch {
    return emptyWorkbenchState();
  }
}

export async function getLastOpenedProjectDir(
  stateFilePath: string,
): Promise<string | null> {
  const state = await readWorkbenchState(stateFilePath);
  return state.lastOpenedProjectDir;
}

export async function saveLastOpenedProjectDir(
  stateFilePath: string,
  projectDir: string | null,
): Promise<WorkbenchState> {
  const normalized =
    projectDir && projectDir.trim().length > 0
      ? path.resolve(projectDir)
      : null;

  const state: WorkbenchState = {
    schemaVersion: WORKBENCH_STATE_SCHEMA_VERSION,
    lastOpenedProjectDir: normalized,
    updatedAt: new Date().toISOString(),
  };

  await writeJsonAtomic(stateFilePath, state);
  return state;
}

export async function reopenLastProject(
  stateFilePath: string,
): Promise<ReopenedProjectResult | null> {
  const lastDir = await getLastOpenedProjectDir(stateFilePath);
  if (!lastDir) {
    return null;
  }

  try {
    const project = await openProject(lastDir);
    return {
      projectDir: path.resolve(lastDir),
      project,
    };
  } catch {
    await saveLastOpenedProjectDir(stateFilePath, null).catch(() => {});
    return null;
  }
}

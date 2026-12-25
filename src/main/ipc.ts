import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import path from 'node:path';
import {
  ExternalToolError,
  launchExternalApp,
} from '../adapters/externalToolRunner';
import { getWorkbenchInfo } from '../core/appInfo';
import {
  checkBuildReadiness,
  listProjectBuilds,
  readBuildLog,
  runProjectBuild,
} from '../core/buildService';
import {
  getExtractionStatus,
  runProjectExtraction,
} from '../core/extractionService';
import {
  deleteGlossaryTerm,
  listGlossaryTerms,
  upsertGlossaryTerm,
} from '../core/glossaryService';
import {
  applyTranslationImport,
  generateExportPackage,
  previewTranslationImport,
} from '../core/interchangeService';
import {
  AddLocaleRequestSchema,
  ApplyImportRequestSchema,
  CreateProjectRequestSchema,
  DeleteGlossaryRequestSchema,
  ExportPackageRequestSchema,
  ListGlossaryRequestSchema,
  LocaleRequestSchema,
  OpenExternalAppRequestSchema,
  PickFileRequestSchema,
  PreviewImportRequestSchema,
  ProjectDirRequestSchema,
  QueryTranslationsRequestSchema,
  ReadBuildLogRequestSchema,
  RegisterBaseRomRequestSchema,
  RegisterModPatchRequestSchema,
  ResolveConflictRequestSchema,
  RevealPathRequestSchema,
  RunBuildRequestSchema,
  RunValidationRequestSchema,
  SaveTranslationEntryRequestSchema,
  SyncCheckNowRequestSchema,
  UpdateLocaleProfileRequestSchema,
  UpdateProjectSettingsRequestSchema,
  UpsertGlossaryRequestSchema,
  toIpcError,
  type IpcResult,
} from '../core/ipcTypes';
import {
  createProject,
  getProjectSummary,
  openProject,
  updateProjectSettings,
} from '../core/projectService';
import {
  registerBaseRom,
  registerModPatch,
  verifyProjectSources,
} from '../core/sourceVerificationService';
import { resolveSafeProjectPath } from '../core/storage';
import { ProjectSyncTracker, resolveFileConflict } from '../core/syncService';
import {
  addLocale,
  getLocaleProfile,
  listLocales,
  queryTranslationEntries,
  saveTranslationEntry,
  updateLocaleProfile,
} from '../core/translationService';
import { runProjectValidation } from '../core/validationService';
import {
  reopenLastProject,
  saveLastOpenedProjectDir,
} from '../core/workbenchState';

let activeTracker: ProjectSyncTracker | null = null;

function getWorkbenchStatePath(): string {
  return path.join(app.getPath('userData'), 'workbench-state.json');
}

async function ensureTracker(projectDir: string): Promise<ProjectSyncTracker> {
  const resolved = path.resolve(projectDir);
  if (activeTracker && activeTracker.projectDir === resolved) {
    return activeTracker;
  }
  if (activeTracker) {
    await activeTracker.stop();
  }
  const tracker = new ProjectSyncTracker(resolved);
  await tracker.initialize();
  tracker.startWatching(() => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send('sync:externalChange', { projectDir: resolved });
    }
  });
  activeTracker = tracker;
  return tracker;
}

async function acknowledgeTrackerPaths(
  projectDir: string,
  relativePaths: readonly string[],
): Promise<void> {
  const resolved = path.resolve(projectDir);
  if (!activeTracker || activeTracker.projectDir !== resolved) {
    return;
  }
  for (const rel of relativePaths) {
    await activeTracker.acknowledgeFile(rel).catch(() => {});
  }
}

async function wrapIpc<T>(fn: () => Promise<T>): Promise<IpcResult<T>> {
  try {
    const data = await fn();
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: toIpcError(error) };
  }
}

export function registerIpcHandlers(): void {
  ipcMain.handle('workbench:getAppInfo', () => getWorkbenchInfo());

  ipcMain.handle('dialog:pickDirectory', async (_event, title?: unknown) =>
    wrapIpc(async () => {
      const dialogTitle =
        typeof title === 'string' && title.trim().length > 0
          ? title.trim()
          : 'Select Directory';
      const result = await dialog.showOpenDialog({
        title: dialogTitle,
        properties: ['openDirectory', 'createDirectory'],
      });
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      return result.filePaths[0] ?? null;
    }),
  );

  ipcMain.handle('dialog:pickFile', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = PickFileRequestSchema.parse(payload);
      const filters =
        parsed.extensions && parsed.extensions.length > 0
          ? [{ name: 'Supported files', extensions: parsed.extensions }]
          : undefined;
      const result = await dialog.showOpenDialog({
        title: parsed.title,
        properties: ['openFile'],
        filters,
      });
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      return result.filePaths[0] ?? null;
    }),
  );

  ipcMain.handle('project:create', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = CreateProjectRequestSchema.parse(payload);
      const created = await createProject(parsed);
      await ensureTracker(parsed.projectDir);
      await saveLastOpenedProjectDir(
        getWorkbenchStatePath(),
        parsed.projectDir,
      ).catch(() => {});
      return created;
    }),
  );

  ipcMain.handle('project:open', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = ProjectDirRequestSchema.parse(payload);
      const opened = await openProject(parsed.projectDir);
      await ensureTracker(parsed.projectDir);
      await saveLastOpenedProjectDir(
        getWorkbenchStatePath(),
        parsed.projectDir,
      ).catch(() => {});
      return opened;
    }),
  );

  ipcMain.handle('project:reopenLast', async () =>
    wrapIpc(async () => {
      const reopened = await reopenLastProject(getWorkbenchStatePath());
      if (reopened) {
        await ensureTracker(reopened.projectDir);
      }
      return reopened;
    }),
  );

  ipcMain.handle('project:getSummary', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = ProjectDirRequestSchema.parse(payload);
      return getProjectSummary(parsed.projectDir);
    }),
  );

  ipcMain.handle('project:updateSettings', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = UpdateProjectSettingsRequestSchema.parse(payload);
      const updated = await updateProjectSettings(
        parsed.projectDir,
        parsed.patch,
      );
      await acknowledgeTrackerPaths(parsed.projectDir, ['project.json']);
      return updated;
    }),
  );

  ipcMain.handle('project:registerBaseRom', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = RegisterBaseRomRequestSchema.parse(payload);
      const res = await registerBaseRom(parsed.projectDir, parsed.romFilePath);
      await acknowledgeTrackerPaths(parsed.projectDir, ['project.json']);
      return res;
    }),
  );

  ipcMain.handle('project:registerModPatch', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = RegisterModPatchRequestSchema.parse(payload);
      const res = await registerModPatch(
        parsed.projectDir,
        parsed.patchFilePath,
        { modDirectoryPath: parsed.modDirectoryPath },
      );
      await acknowledgeTrackerPaths(parsed.projectDir, ['project.json']);
      return res;
    }),
  );

  ipcMain.handle('project:verifySources', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = ProjectDirRequestSchema.parse(payload);
      return verifyProjectSources(parsed.projectDir);
    }),
  );

  ipcMain.handle('extract:run', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = ProjectDirRequestSchema.parse(payload);
      const result = await runProjectExtraction(parsed.projectDir);
      const tracker = await ensureTracker(parsed.projectDir);
      await tracker.initialize();
      return result;
    }),
  );

  ipcMain.handle('extract:getStatus', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = ProjectDirRequestSchema.parse(payload);
      return getExtractionStatus(parsed.projectDir);
    }),
  );

  ipcMain.handle('translations:listLocales', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = ProjectDirRequestSchema.parse(payload);
      return listLocales(parsed.projectDir);
    }),
  );

  ipcMain.handle('translations:addLocale', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = AddLocaleRequestSchema.parse(payload);
      const profile = await addLocale(parsed.projectDir, {
        locale: parsed.locale,
        displayName: parsed.displayName,
      });
      const tracker = await ensureTracker(parsed.projectDir);
      await tracker.initialize();
      return profile;
    }),
  );

  ipcMain.handle(
    'translations:getLocaleProfile',
    async (_event, payload: unknown) =>
      wrapIpc(async () => {
        const parsed = LocaleRequestSchema.parse(payload);
        return getLocaleProfile(parsed.projectDir, parsed.locale);
      }),
  );

  ipcMain.handle(
    'translations:updateLocaleProfile',
    async (_event, payload: unknown) =>
      wrapIpc(async () => {
        const parsed = UpdateLocaleProfileRequestSchema.parse(payload);
        const updated = await updateLocaleProfile(
          parsed.projectDir,
          parsed.locale,
          parsed.patch,
        );
        await acknowledgeTrackerPaths(parsed.projectDir, [
          `translations/${parsed.locale}/locale.json`,
        ]);
        return updated;
      }),
  );

  ipcMain.handle(
    'translations:queryEntries',
    async (_event, payload: unknown) =>
      wrapIpc(async () => {
        const parsed = QueryTranslationsRequestSchema.parse(payload);
        return queryTranslationEntries(parsed.projectDir, parsed);
      }),
  );

  ipcMain.handle('translations:saveEntry', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = SaveTranslationEntryRequestSchema.parse(payload);
      const saved = await saveTranslationEntry(parsed.projectDir, parsed);
      await acknowledgeTrackerPaths(parsed.projectDir, [
        `translations/${parsed.locale}/${parsed.category}.json`,
      ]);
      return saved;
    }),
  );

  ipcMain.handle('glossary:listTerms', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = ListGlossaryRequestSchema.parse(payload);
      return listGlossaryTerms(parsed.projectDir, {
        search: parsed.search,
        category: parsed.category,
      });
    }),
  );

  ipcMain.handle('glossary:upsertTerm', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = UpsertGlossaryRequestSchema.parse(payload);
      const saved = await upsertGlossaryTerm(parsed.projectDir, parsed.term);
      await acknowledgeTrackerPaths(parsed.projectDir, [
        'metadata/glossary.json',
      ]);
      return saved;
    }),
  );

  ipcMain.handle('glossary:deleteTerm', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = DeleteGlossaryRequestSchema.parse(payload);
      const deleted = await deleteGlossaryTerm(
        parsed.projectDir,
        parsed.termId,
      );
      await acknowledgeTrackerPaths(parsed.projectDir, [
        'metadata/glossary.json',
      ]);
      return deleted;
    }),
  );

  ipcMain.handle('sync:checkNow', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = SyncCheckNowRequestSchema.parse(payload);
      const tracker = await ensureTracker(parsed.projectDir);
      return tracker.checkNow(parsed.dirtyRelativePaths);
    }),
  );

  ipcMain.handle('sync:resolveConflict', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = ResolveConflictRequestSchema.parse(payload);
      const result = await resolveFileConflict(parsed.projectDir, {
        relativePath: parsed.relativePath,
        resolution: parsed.resolution,
        localData: parsed.localData,
      });
      await acknowledgeTrackerPaths(parsed.projectDir, [result.relativePath]);
      return result;
    }),
  );

  ipcMain.handle('sync:openInExternalApp', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = OpenExternalAppRequestSchema.parse(payload);
      const resolvedRoot = path.resolve(parsed.projectDir);

      if (!parsed.appId) {
        const target =
          parsed.relativeTarget === '.' || parsed.relativeTarget === ''
            ? resolvedRoot
            : resolveSafeProjectPath(resolvedRoot, parsed.relativeTarget);
        const err = await shell.openPath(target);
        if (err) {
          throw new ExternalToolError('LAUNCH_FAILED', err);
        }
        return { launched: 'system-default', targetPath: target };
      }

      const project = await openProject(resolvedRoot);
      const app = project.externalApps.find((item) => item.id === parsed.appId);
      if (!app) {
        throw new ExternalToolError(
          'INVALID_EXECUTABLE',
          `Configured external app "${parsed.appId}" not found.`,
        );
      }

      const spec = await launchExternalApp({
        projectDir: resolvedRoot,
        relativeTarget: parsed.relativeTarget,
        app,
      });
      return { launched: app.name, targetPath: spec.targetPath };
    }),
  );

  ipcMain.handle('sync:revealInFileManager', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = RevealPathRequestSchema.parse(payload);
      const resolvedRoot = path.resolve(parsed.projectDir);
      const target =
        parsed.relativeTarget === '.' || parsed.relativeTarget === ''
          ? resolvedRoot
          : resolveSafeProjectPath(resolvedRoot, parsed.relativeTarget);
      shell.showItemInFolder(target);
      return { targetPath: target };
    }),
  );

  ipcMain.handle(
    'interchange:exportPackage',
    async (_event, payload: unknown) =>
      wrapIpc(async () => {
        const parsed = ExportPackageRequestSchema.parse(payload);
        return generateExportPackage(parsed.projectDir, parsed);
      }),
  );

  ipcMain.handle(
    'interchange:previewImport',
    async (_event, payload: unknown) =>
      wrapIpc(async () => {
        const parsed = PreviewImportRequestSchema.parse(payload);
        return previewTranslationImport(parsed.projectDir, parsed);
      }),
  );

  ipcMain.handle('interchange:applyImport', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = ApplyImportRequestSchema.parse(payload);
      const result = await applyTranslationImport(parsed.projectDir, parsed);
      if (result.updatedFiles.length > 0) {
        await acknowledgeTrackerPaths(parsed.projectDir, result.updatedFiles);
      }
      return result;
    }),
  );

  ipcMain.handle('validation:run', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = RunValidationRequestSchema.parse(payload);
      return runProjectValidation(parsed.projectDir, {
        locale: parsed.locale,
        category: parsed.category,
      });
    }),
  );

  ipcMain.handle('build:checkReadiness', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = LocaleRequestSchema.parse(payload);
      return checkBuildReadiness(parsed.projectDir, parsed.locale);
    }),
  );

  ipcMain.handle('build:run', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = RunBuildRequestSchema.parse(payload);
      return runProjectBuild(parsed.projectDir, {
        locale: parsed.locale,
        patchFormats: parsed.patchFormats,
        patchTargetMode: parsed.patchTargetMode,
      });
    }),
  );

  ipcMain.handle('build:list', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = ProjectDirRequestSchema.parse(payload);
      return listProjectBuilds(parsed.projectDir);
    }),
  );

  ipcMain.handle('build:getLog', async (_event, payload: unknown) =>
    wrapIpc(async () => {
      const parsed = ReadBuildLogRequestSchema.parse(payload);
      return readBuildLog(parsed.projectDir, parsed.buildId);
    }),
  );
}

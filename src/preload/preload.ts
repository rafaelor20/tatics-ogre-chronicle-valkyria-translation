import { contextBridge, ipcRenderer } from 'electron';
import type { WorkbenchInfo } from '../core/appInfo';
import type {
  BuildReadinessResult,
  BuildRunResult,
} from '../core/buildService';
import type {
  ExtractionRunResult,
  ExtractionStatus,
} from '../core/extractionService';
import type {
  ApplyImportResult,
  ExportPackageFormat,
  GenerateExportPackageResult,
  ImportFileFormat,
  ImportPreviewResult,
} from '../core/interchangeService';
import type { IpcResult } from '../core/ipcTypes';
import type {
  ProjectSummary,
  UpdateProjectSettingsInput,
} from '../core/projectService';
import type {
  BuildManifest,
  GlossaryTerm,
  LocaleProfile,
  PatchFormat,
  PatchTargetMode,
  Project,
  TextCategory,
  TextOrigin,
  TranslationEntry,
  TranslationStatus,
} from '../core/schemas';
import type {
  ProjectSourcesVerificationResult,
  RegisterBaseRomResult,
  RegisterModPatchResult,
} from '../core/sourceVerificationService';
import type {
  ExternalSyncDiff,
  ResolveConflictResult,
} from '../core/syncService';
import type {
  TranslationQueryResult,
  UpdateLocaleProfileInput,
} from '../core/translationService';
import type { ValidationReport } from '../core/validationService';
import type { ReopenedProjectResult } from '../core/workbenchState';

export interface WorkbenchBridge {
  getAppInfo: () => Promise<WorkbenchInfo>;
  pickDirectory: (title?: string) => Promise<IpcResult<string | null>>;
  pickFile: (payload: {
    title: string;
    extensions?: string[];
  }) => Promise<IpcResult<string | null>>;
  createProject: (payload: {
    projectDir: string;
    name: string;
  }) => Promise<IpcResult<Project>>;
  openProject: (payload: { projectDir: string }) => Promise<IpcResult<Project>>;
  reopenLastProject: () => Promise<IpcResult<ReopenedProjectResult | null>>;
  getProjectSummary: (payload: {
    projectDir: string;
  }) => Promise<IpcResult<ProjectSummary>>;
  updateProjectSettings: (payload: {
    projectDir: string;
    patch: UpdateProjectSettingsInput;
  }) => Promise<IpcResult<Project>>;
  registerBaseRom: (payload: {
    projectDir: string;
    romFilePath: string;
  }) => Promise<IpcResult<RegisterBaseRomResult>>;
  registerModPatch: (payload: {
    projectDir: string;
    patchFilePath: string;
    modDirectoryPath?: string;
  }) => Promise<IpcResult<RegisterModPatchResult>>;
  verifyProjectSources: (payload: {
    projectDir: string;
  }) => Promise<IpcResult<ProjectSourcesVerificationResult>>;
  runExtraction: (payload: {
    projectDir: string;
  }) => Promise<IpcResult<ExtractionRunResult>>;
  getExtractionStatus: (payload: {
    projectDir: string;
  }) => Promise<IpcResult<ExtractionStatus>>;
  listLocales: (payload: {
    projectDir: string;
  }) => Promise<IpcResult<LocaleProfile[]>>;
  addLocale: (payload: {
    projectDir: string;
    locale: string;
    displayName: string;
  }) => Promise<IpcResult<LocaleProfile>>;
  getLocaleProfile: (payload: {
    projectDir: string;
    locale: string;
  }) => Promise<IpcResult<LocaleProfile>>;
  updateLocaleProfile: (payload: {
    projectDir: string;
    locale: string;
    patch: UpdateLocaleProfileInput;
  }) => Promise<IpcResult<LocaleProfile>>;
  queryTranslationEntries: (payload: {
    projectDir: string;
    locale: string;
    category?: TextCategory;
    origin?: TextOrigin;
    status?: TranslationStatus;
    search?: string;
    staleOnly?: boolean;
    offset?: number;
    limit?: number;
  }) => Promise<IpcResult<TranslationQueryResult>>;
  saveTranslationEntry: (payload: {
    projectDir: string;
    locale: string;
    category: TextCategory;
    entryId: string;
    translatedText: string | null;
    status: TranslationStatus;
    notes?: string;
  }) => Promise<IpcResult<TranslationEntry>>;
  listGlossaryTerms: (payload: {
    projectDir: string;
    search?: string;
    category?: string;
  }) => Promise<IpcResult<GlossaryTerm[]>>;
  upsertGlossaryTerm: (payload: {
    projectDir: string;
    term: GlossaryTerm;
  }) => Promise<IpcResult<GlossaryTerm>>;
  deleteGlossaryTerm: (payload: {
    projectDir: string;
    termId: string;
  }) => Promise<IpcResult<boolean>>;
  checkSyncNow: (payload: {
    projectDir: string;
    dirtyRelativePaths: string[];
  }) => Promise<IpcResult<ExternalSyncDiff>>;
  resolveConflict: (payload: {
    projectDir: string;
    relativePath: string;
    resolution: 'reload_disk' | 'keep_local';
    localData?: unknown;
  }) => Promise<IpcResult<ResolveConflictResult>>;
  openInExternalApp: (payload: {
    projectDir: string;
    relativeTarget: string;
    appId?: string;
  }) => Promise<IpcResult<{ launched: string; targetPath: string }>>;
  revealInFileManager: (payload: {
    projectDir: string;
    relativeTarget: string;
  }) => Promise<IpcResult<{ targetPath: string }>>;
  onExternalSyncChange: (
    listener: (payload: { projectDir: string }) => void,
  ) => () => void;
  onMenuCreateProject: (listener: () => void) => () => void;
  onMenuChangeProject: (listener: () => void) => () => void;
  generateExportPackage: (payload: {
    projectDir: string;
    locale: string;
    format: ExportPackageFormat;
    outputDir: string;
    category?: TextCategory;
    origin?: TextOrigin;
    status?: TranslationStatus;
  }) => Promise<IpcResult<GenerateExportPackageResult>>;
  previewTranslationImport: (payload: {
    projectDir: string;
    locale: string;
    filePath: string;
    format?: ImportFileFormat;
  }) => Promise<IpcResult<ImportPreviewResult>>;
  applyTranslationImport: (payload: {
    projectDir: string;
    locale: string;
    filePath: string;
    format?: ImportFileFormat;
    overwriteConflicts: boolean;
    selectedEntryIds?: string[];
  }) => Promise<IpcResult<ApplyImportResult>>;
  runValidation: (payload: {
    projectDir: string;
    locale: string;
    category?: TextCategory;
  }) => Promise<IpcResult<ValidationReport>>;
  checkBuildReadiness: (payload: {
    projectDir: string;
    locale: string;
  }) => Promise<IpcResult<BuildReadinessResult>>;
  runBuild: (payload: {
    projectDir: string;
    locale: string;
    patchFormats?: PatchFormat[];
    patchTargetMode?: PatchTargetMode;
  }) => Promise<IpcResult<BuildRunResult>>;
  listBuilds: (payload: {
    projectDir: string;
  }) => Promise<IpcResult<BuildManifest[]>>;
  readBuildLog: (payload: {
    projectDir: string;
    buildId: string;
  }) => Promise<IpcResult<string>>;
}

const bridge: WorkbenchBridge = {
  getAppInfo: () => ipcRenderer.invoke('workbench:getAppInfo'),
  pickDirectory: (title) => ipcRenderer.invoke('dialog:pickDirectory', title),
  pickFile: (payload) => ipcRenderer.invoke('dialog:pickFile', payload),
  createProject: (payload) => ipcRenderer.invoke('project:create', payload),
  openProject: (payload) => ipcRenderer.invoke('project:open', payload),
  reopenLastProject: () => ipcRenderer.invoke('project:reopenLast'),
  getProjectSummary: (payload) =>
    ipcRenderer.invoke('project:getSummary', payload),
  updateProjectSettings: (payload) =>
    ipcRenderer.invoke('project:updateSettings', payload),
  registerBaseRom: (payload) =>
    ipcRenderer.invoke('project:registerBaseRom', payload),
  registerModPatch: (payload) =>
    ipcRenderer.invoke('project:registerModPatch', payload),
  verifyProjectSources: (payload) =>
    ipcRenderer.invoke('project:verifySources', payload),
  runExtraction: (payload) => ipcRenderer.invoke('extract:run', payload),
  getExtractionStatus: (payload) =>
    ipcRenderer.invoke('extract:getStatus', payload),
  listLocales: (payload) =>
    ipcRenderer.invoke('translations:listLocales', payload),
  addLocale: (payload) => ipcRenderer.invoke('translations:addLocale', payload),
  getLocaleProfile: (payload) =>
    ipcRenderer.invoke('translations:getLocaleProfile', payload),
  updateLocaleProfile: (payload) =>
    ipcRenderer.invoke('translations:updateLocaleProfile', payload),
  queryTranslationEntries: (payload) =>
    ipcRenderer.invoke('translations:queryEntries', payload),
  saveTranslationEntry: (payload) =>
    ipcRenderer.invoke('translations:saveEntry', payload),
  listGlossaryTerms: (payload) =>
    ipcRenderer.invoke('glossary:listTerms', payload),
  upsertGlossaryTerm: (payload) =>
    ipcRenderer.invoke('glossary:upsertTerm', payload),
  deleteGlossaryTerm: (payload) =>
    ipcRenderer.invoke('glossary:deleteTerm', payload),
  checkSyncNow: (payload) => ipcRenderer.invoke('sync:checkNow', payload),
  resolveConflict: (payload) =>
    ipcRenderer.invoke('sync:resolveConflict', payload),
  openInExternalApp: (payload) =>
    ipcRenderer.invoke('sync:openInExternalApp', payload),
  revealInFileManager: (payload) =>
    ipcRenderer.invoke('sync:revealInFileManager', payload),
  onExternalSyncChange: (listener) => {
    const wrapped = (
      _event: Electron.IpcRendererEvent,
      payload: { projectDir: string },
    ) => {
      listener(payload);
    };
    ipcRenderer.on('sync:externalChange', wrapped);
    return () => {
      ipcRenderer.off('sync:externalChange', wrapped);
    };
  },
  onMenuCreateProject: (listener) => {
    const wrapped = () => {
      listener();
    };
    ipcRenderer.on('menu:createProject', wrapped);
    return () => {
      ipcRenderer.off('menu:createProject', wrapped);
    };
  },
  onMenuChangeProject: (listener) => {
    const wrapped = () => {
      listener();
    };
    ipcRenderer.on('menu:changeProject', wrapped);
    return () => {
      ipcRenderer.off('menu:changeProject', wrapped);
    };
  },
  generateExportPackage: (payload) =>
    ipcRenderer.invoke('interchange:exportPackage', payload),
  previewTranslationImport: (payload) =>
    ipcRenderer.invoke('interchange:previewImport', payload),
  applyTranslationImport: (payload) =>
    ipcRenderer.invoke('interchange:applyImport', payload),
  runValidation: (payload) => ipcRenderer.invoke('validation:run', payload),
  checkBuildReadiness: (payload) =>
    ipcRenderer.invoke('build:checkReadiness', payload),
  runBuild: (payload) => ipcRenderer.invoke('build:run', payload),
  listBuilds: (payload) => ipcRenderer.invoke('build:list', payload),
  readBuildLog: (payload) => ipcRenderer.invoke('build:getLog', payload),
};

contextBridge.exposeInMainWorld('workbench', bridge);

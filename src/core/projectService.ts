import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { WORKBENCH_INFO } from './appInfo';
import {
  CURRENT_SCHEMA_VERSION,
  ExtractedCategoryFileSchema,
  GlossaryFileSchema,
  ProjectSchema,
  TranslationCategoryFileSchema,
  exportDomainJsonSchemas,
  isValidCategoryJsonFile,
  type ExternalAppConfig,
  type GlossaryFile,
  type LocaleProfile,
  type Project,
  type TranslationStatus,
} from './schemas';
import {
  createBackupSnapshot,
  readJsonFile,
  resolveSafeProjectPath,
  writeJsonAtomic,
} from './storage';

export type ProjectServiceErrorCode =
  | 'PROJECT_ALREADY_EXISTS'
  | 'INVALID_PROJECT_SETTINGS';

export class ProjectServiceError extends Error {
  readonly code: ProjectServiceErrorCode;

  constructor(code: ProjectServiceErrorCode, message: string) {
    super(message);
    this.name = 'ProjectServiceError';
    this.code = code;
  }
}

export interface CreateProjectInput {
  readonly projectDir: string;
  readonly name: string;
}

export interface UpdateProjectSettingsInput {
  readonly name?: string;
  readonly defaultLocale?: string;
  readonly externalApps?: ExternalAppConfig[];
  readonly toolConfig?: Project['toolConfig'];
}

export interface LocaleProgressSummary {
  readonly totalEntries: number;
  readonly statusCounts: Record<TranslationStatus, number>;
}

export interface ProjectSummary {
  readonly projectDir: string;
  readonly project: Project;
  readonly sourceVerification: {
    readonly baseRomVerified: boolean;
    readonly modPatchVerified: boolean;
  };
  readonly extractedCategoryCount: number;
  readonly extractedEntryCount: number;
  readonly glossaryTermCount: number;
  readonly locales: Record<string, LocaleProgressSummary>;
}

const PROJECT_DIRECTORIES = [
  'extracted',
  'translations/en',
  'metadata',
  'schemas',
  'builds',
  'patches',
] as const;

function createDefaultEnglishLocaleProfile(): LocaleProfile {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    locale: WORKBENCH_INFO.defaultLocale,
    displayName: 'English',
    characterTable: {
      profileName: 'to_cv2_latin_pending',
      notes:
        'Full-width Latin in TO_CV2 uses 2-byte 0x01 codes; half-width/VWF table to be finalized during extraction/insertion.',
    },
    fontRequirements: {
      requiresCustomFont: true,
      notes:
        'Fixed-stride CV2 name tables (16–17 bytes) require compact/half-width or VWF glyph mapping for full English names.',
    },
    textLimits: {},
    validationRules: {
      enforceControlCodeParity: true,
      enforceByteLimits: true,
      warnOnUntranslated: true,
    },
  };
}

function createEmptyGlossary(): GlossaryFile {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    terms: [],
  };
}

function emptyStatusCounts(): Record<TranslationStatus, number> {
  return {
    untranslated: 0,
    translated: 0,
    in_review: 0,
    approved: 0,
    error: 0,
  };
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function listJsonFiles(dirPath: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

export async function createProject(
  input: CreateProjectInput,
): Promise<Project> {
  const trimmedName = input.name.trim();
  if (!trimmedName) {
    throw new ProjectServiceError(
      'INVALID_PROJECT_SETTINGS',
      'Project name must not be empty.',
    );
  }

  const resolvedRoot = path.resolve(input.projectDir);
  await fs.mkdir(resolvedRoot, { recursive: true });

  const projectJsonPath = resolveSafeProjectPath(resolvedRoot, 'project.json');
  if (await fileExists(projectJsonPath)) {
    throw new ProjectServiceError(
      'PROJECT_ALREADY_EXISTS',
      `A project already exists at ${projectJsonPath}.`,
    );
  }

  for (const dirRel of PROJECT_DIRECTORIES) {
    const dirAbs = resolveSafeProjectPath(resolvedRoot, dirRel);
    await fs.mkdir(dirAbs, { recursive: true });
  }

  const now = new Date().toISOString();
  const project: Project = ProjectSchema.parse({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: crypto.randomUUID(),
    name: trimmedName,
    createdAt: now,
    updatedAt: now,
    targetGame: {
      game: WORKBENCH_INFO.targetGame,
      mod: WORKBENCH_INFO.targetMod,
    },
    sourceFiles: {},
    locales: [WORKBENCH_INFO.defaultLocale],
    defaultLocale: WORKBENCH_INFO.defaultLocale,
    externalApps: [],
    toolConfig: {
      patchFormats: ['bps'],
      patchTargetMode: 'cv2_patched_rom',
    },
  });

  await writeJsonAtomic(projectJsonPath, project);
  await writeJsonAtomic(
    resolveSafeProjectPath(resolvedRoot, 'translations/en/locale.json'),
    createDefaultEnglishLocaleProfile(),
  );
  await writeJsonAtomic(
    resolveSafeProjectPath(resolvedRoot, 'metadata/glossary.json'),
    createEmptyGlossary(),
  );

  const schemas = exportDomainJsonSchemas();
  for (const [fileName, schemaDoc] of Object.entries(schemas)) {
    await writeJsonAtomic(
      resolveSafeProjectPath(resolvedRoot, `schemas/${fileName}`),
      schemaDoc,
    );
  }

  return project;
}

export async function openProject(projectDir: string): Promise<Project> {
  const resolvedRoot = path.resolve(projectDir);
  const projectJsonPath = resolveSafeProjectPath(resolvedRoot, 'project.json');
  return readJsonFile(projectJsonPath, ProjectSchema);
}

export async function getProjectSummary(
  projectDir: string,
): Promise<ProjectSummary> {
  const resolvedRoot = path.resolve(projectDir);
  const project = await openProject(resolvedRoot);

  const extractedDir = resolveSafeProjectPath(resolvedRoot, 'extracted');
  const extractedFiles = await listJsonFiles(extractedDir);
  let extractedEntryCount = 0;

  for (const fileName of extractedFiles) {
    const fileData = await readJsonFile(
      resolveSafeProjectPath(resolvedRoot, `extracted/${fileName}`),
      ExtractedCategoryFileSchema,
    );
    extractedEntryCount += fileData.entries.length;
  }

  const localesSummary: Record<string, LocaleProgressSummary> = {};
  for (const locale of project.locales) {
    const statusCounts = emptyStatusCounts();
    let totalEntries = 0;

    const localeDir = resolveSafeProjectPath(
      resolvedRoot,
      `translations/${locale}`,
    );
    const localeFiles = (await listJsonFiles(localeDir)).filter(
      isValidCategoryJsonFile,
    );

    for (const fileName of localeFiles) {
      const fileData = await readJsonFile(
        resolveSafeProjectPath(
          resolvedRoot,
          `translations/${locale}/${fileName}`,
        ),
        TranslationCategoryFileSchema,
      );
      for (const entry of fileData.entries) {
        statusCounts[entry.status] += 1;
        totalEntries += 1;
      }
    }

    localesSummary[locale] = {
      totalEntries,
      statusCounts,
    };
  }

  let glossaryTermCount = 0;
  const glossaryPath = resolveSafeProjectPath(
    resolvedRoot,
    'metadata/glossary.json',
  );
  if (await fileExists(glossaryPath)) {
    const glossary = await readJsonFile(glossaryPath, GlossaryFileSchema);
    glossaryTermCount = glossary.terms.length;
  }

  return {
    projectDir: resolvedRoot,
    project,
    sourceVerification: {
      baseRomVerified: project.sourceFiles.baseRom?.verified ?? false,
      modPatchVerified: project.sourceFiles.modPatch?.verified ?? false,
    },
    extractedCategoryCount: extractedFiles.length,
    extractedEntryCount,
    glossaryTermCount,
    locales: localesSummary,
  };
}

export async function updateProjectSettings(
  projectDir: string,
  patch: UpdateProjectSettingsInput,
): Promise<Project> {
  const resolvedRoot = path.resolve(projectDir);
  const current = await openProject(resolvedRoot);

  const candidate = {
    ...current,
    name: patch.name !== undefined ? patch.name.trim() : current.name,
    defaultLocale:
      patch.defaultLocale !== undefined
        ? patch.defaultLocale
        : current.defaultLocale,
    externalApps:
      patch.externalApps !== undefined
        ? patch.externalApps
        : current.externalApps,
    toolConfig:
      patch.toolConfig !== undefined ? patch.toolConfig : current.toolConfig,
    updatedAt: new Date().toISOString(),
  };

  const parsed = ProjectSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new ProjectServiceError(
      'INVALID_PROJECT_SETTINGS',
      parsed.error.issues
        .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
        .join('; '),
    );
  }

  await createBackupSnapshot(resolvedRoot, ['project.json'], 'update-settings');
  const projectJsonPath = resolveSafeProjectPath(resolvedRoot, 'project.json');
  await writeJsonAtomic(projectJsonPath, parsed.data);

  return parsed.data;
}

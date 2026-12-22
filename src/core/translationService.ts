import fs from 'node:fs/promises';
import path from 'node:path';
import { openProject } from './projectService';
import {
  CURRENT_SCHEMA_VERSION,
  ExtractedCategoryFileSchema,
  LocaleProfileSchema,
  LocaleTagSchema,
  ProjectSchema,
  TranslationCategoryFileSchema,
  TranslationEntrySchema,
  isValidCategoryJsonFile,
  type LocaleProfile,
  type SourceTextEntry,
  type TextCategory,
  type TextOrigin,
  type TranslationCategoryFile,
  type TranslationEntry,
  type TranslationStatus,
} from './schemas';
import {
  createBackupSnapshot,
  readJsonFile,
  resolveSafeProjectPath,
  writeJsonAtomic,
} from './storage';

export type TranslationServiceErrorCode =
  | 'LOCALE_ALREADY_EXISTS'
  | 'LOCALE_NOT_FOUND'
  | 'ENTRY_NOT_FOUND'
  | 'INVALID_LOCALE_PROFILE';

export class TranslationServiceError extends Error {
  readonly code: TranslationServiceErrorCode;

  constructor(code: TranslationServiceErrorCode, message: string) {
    super(message);
    this.name = 'TranslationServiceError';
    this.code = code;
  }
}

export interface AddLocaleInput {
  readonly locale: string;
  readonly displayName: string;
}

export interface UpdateLocaleProfileInput {
  readonly displayName?: string;
  readonly characterTable?: LocaleProfile['characterTable'];
  readonly fontRequirements?: LocaleProfile['fontRequirements'];
  readonly textLimits?: LocaleProfile['textLimits'];
  readonly validationRules?: LocaleProfile['validationRules'];
}

export interface TranslationQuery {
  readonly locale: string;
  readonly category?: TextCategory;
  readonly origin?: TextOrigin;
  readonly status?: TranslationStatus;
  readonly search?: string;
  readonly staleOnly?: boolean;
  readonly offset?: number;
  readonly limit?: number;
}

export interface JoinedTranslationItem {
  readonly entryId: string;
  readonly category: TextCategory;
  readonly source: SourceTextEntry | null;
  readonly translation: TranslationEntry;
  readonly isStale: boolean;
  readonly isOrphaned: boolean;
}

export interface TranslationQueryResult {
  readonly total: number;
  readonly items: JoinedTranslationItem[];
  readonly statusCounts: Record<TranslationStatus, number>;
  readonly categories: TextCategory[];
}

export interface SaveTranslationEntryInput {
  readonly locale: string;
  readonly category: TextCategory;
  readonly entryId: string;
  readonly translatedText: string | null;
  readonly status: TranslationStatus;
  readonly notes?: string;
  readonly updatedBy?: string;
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

function emptyStatusCounts(): Record<TranslationStatus, number> {
  return {
    untranslated: 0,
    translated: 0,
    in_review: 0,
    approved: 0,
    error: 0,
  };
}

export async function listLocales(
  projectDir: string,
): Promise<LocaleProfile[]> {
  const resolvedRoot = path.resolve(projectDir);
  const project = await openProject(resolvedRoot);
  const profiles: LocaleProfile[] = [];

  for (const locale of project.locales) {
    const profilePath = resolveSafeProjectPath(
      resolvedRoot,
      `translations/${locale}/locale.json`,
    );
    profiles.push(await readJsonFile(profilePath, LocaleProfileSchema));
  }

  return profiles;
}

export async function getLocaleProfile(
  projectDir: string,
  locale: string,
): Promise<LocaleProfile> {
  const resolvedRoot = path.resolve(projectDir);
  const project = await openProject(resolvedRoot);
  if (!project.locales.includes(locale)) {
    throw new TranslationServiceError(
      'LOCALE_NOT_FOUND',
      `Locale "${locale}" is not configured in this project.`,
    );
  }
  return readJsonFile(
    resolveSafeProjectPath(resolvedRoot, `translations/${locale}/locale.json`),
    LocaleProfileSchema,
  );
}

export async function addLocale(
  projectDir: string,
  input: AddLocaleInput,
): Promise<LocaleProfile> {
  const resolvedRoot = path.resolve(projectDir);
  const locale = LocaleTagSchema.parse(input.locale.trim());
  const displayName = input.displayName.trim();
  if (!displayName) {
    throw new TranslationServiceError(
      'INVALID_LOCALE_PROFILE',
      'Display name must not be empty.',
    );
  }

  const project = await openProject(resolvedRoot);
  if (project.locales.includes(locale)) {
    throw new TranslationServiceError(
      'LOCALE_ALREADY_EXISTS',
      `Locale "${locale}" already exists in this project.`,
    );
  }

  const localeDir = resolveSafeProjectPath(
    resolvedRoot,
    `translations/${locale}`,
  );
  await fs.mkdir(localeDir, { recursive: true });

  const profile: LocaleProfile = LocaleProfileSchema.parse({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    locale,
    displayName,
    characterTable: {
      profileName: `to_cv2_${locale.toLowerCase().replaceAll('-', '_')}_pending`,
      notes:
        'Configure character table and font constraints for this target language.',
    },
    fontRequirements: {
      requiresCustomFont: true,
      notes:
        'Verify glyph availability for any accented or non-Japanese characters.',
    },
    textLimits: {},
    validationRules: {
      enforceControlCodeParity: true,
      enforceByteLimits: true,
      warnOnUntranslated: true,
    },
  });

  await writeJsonAtomic(
    resolveSafeProjectPath(resolvedRoot, `translations/${locale}/locale.json`),
    profile,
  );

  // Seed untranslated translation stubs for every existing extracted category without duplicating source data
  const now = new Date().toISOString();
  const extractedDir = resolveSafeProjectPath(resolvedRoot, 'extracted');
  const extractedFiles = await listJsonFiles(extractedDir);

  for (const fileName of extractedFiles) {
    const extracted = await readJsonFile(
      resolveSafeProjectPath(resolvedRoot, `extracted/${fileName}`),
      ExtractedCategoryFileSchema,
    );
    const translationFile: TranslationCategoryFile =
      TranslationCategoryFileSchema.parse({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        locale,
        category: extracted.category,
        entries: extracted.entries.map((entry) => ({
          entryId: entry.id,
          locale,
          translatedText: null,
          status: 'untranslated',
          updatedAt: now,
          updatedBy: 'locale-init',
        })),
      });
    await writeJsonAtomic(
      resolveSafeProjectPath(
        resolvedRoot,
        `translations/${locale}/${extracted.category}.json`,
      ),
      translationFile,
    );
  }

  const updatedProject = ProjectSchema.parse({
    ...project,
    locales: [...project.locales, locale],
    updatedAt: now,
  });

  await createBackupSnapshot(
    resolvedRoot,
    ['project.json'],
    `add-locale-${locale}`,
  );
  await writeJsonAtomic(
    resolveSafeProjectPath(resolvedRoot, 'project.json'),
    updatedProject,
  );

  return profile;
}

export async function updateLocaleProfile(
  projectDir: string,
  locale: string,
  patch: UpdateLocaleProfileInput,
): Promise<LocaleProfile> {
  const resolvedRoot = path.resolve(projectDir);
  const current = await getLocaleProfile(resolvedRoot, locale);

  const candidate = {
    ...current,
    displayName:
      patch.displayName !== undefined
        ? patch.displayName.trim()
        : current.displayName,
    characterTable:
      patch.characterTable !== undefined
        ? patch.characterTable
        : current.characterTable,
    fontRequirements:
      patch.fontRequirements !== undefined
        ? patch.fontRequirements
        : current.fontRequirements,
    textLimits:
      patch.textLimits !== undefined ? patch.textLimits : current.textLimits,
    validationRules:
      patch.validationRules !== undefined
        ? patch.validationRules
        : current.validationRules,
  };

  const parsed = LocaleProfileSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new TranslationServiceError(
      'INVALID_LOCALE_PROFILE',
      parsed.error.issues
        .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
        .join('; '),
    );
  }

  const relPath = `translations/${locale}/locale.json`;
  await createBackupSnapshot(
    resolvedRoot,
    [relPath],
    `update-locale-${locale}`,
  );
  await writeJsonAtomic(
    resolveSafeProjectPath(resolvedRoot, relPath),
    parsed.data,
  );

  return parsed.data;
}

export async function queryTranslationEntries(
  projectDir: string,
  query: TranslationQuery,
): Promise<TranslationQueryResult> {
  const resolvedRoot = path.resolve(projectDir);
  const project = await openProject(resolvedRoot);
  if (!project.locales.includes(query.locale)) {
    throw new TranslationServiceError(
      'LOCALE_NOT_FOUND',
      `Locale "${query.locale}" is not configured in this project.`,
    );
  }

  const extractedDir = resolveSafeProjectPath(resolvedRoot, 'extracted');
  const localeDir = resolveSafeProjectPath(
    resolvedRoot,
    `translations/${query.locale}`,
  );

  const extractedFiles = await listJsonFiles(extractedDir);
  const translationFiles = (await listJsonFiles(localeDir)).filter(
    isValidCategoryJsonFile,
  );

  const sourceByCategory = new Map<
    TextCategory,
    Map<string, SourceTextEntry>
  >();
  const availableCategories = new Set<TextCategory>();

  for (const fileName of extractedFiles) {
    const file = await readJsonFile(
      resolveSafeProjectPath(resolvedRoot, `extracted/${fileName}`),
      ExtractedCategoryFileSchema,
    );
    availableCategories.add(file.category);
    const map = new Map<string, SourceTextEntry>();
    for (const entry of file.entries) {
      map.set(entry.id, entry);
    }
    sourceByCategory.set(file.category, map);
  }

  const transByCategory = new Map<
    TextCategory,
    Map<string, TranslationEntry>
  >();
  for (const fileName of translationFiles) {
    const file = await readJsonFile(
      resolveSafeProjectPath(
        resolvedRoot,
        `translations/${query.locale}/${fileName}`,
      ),
      TranslationCategoryFileSchema,
    );
    availableCategories.add(file.category);
    const map = new Map<string, TranslationEntry>();
    for (const entry of file.entries) {
      map.set(entry.entryId, entry);
    }
    transByCategory.set(file.category, map);
  }

  const categoriesToInspect = query.category
    ? [query.category]
    : Array.from(availableCategories).sort();

  const searchNeedle = query.search?.trim().toLowerCase() ?? '';
  const allMatched: JoinedTranslationItem[] = [];
  const statusCounts = emptyStatusCounts();

  for (const category of categoriesToInspect) {
    const sourceMap = sourceByCategory.get(category) ?? new Map();
    const transMap = transByCategory.get(category) ?? new Map();
    const allIds = Array.from(
      new Set<string>([...sourceMap.keys(), ...transMap.keys()]),
    ).sort();

    for (const entryId of allIds) {
      const source = sourceMap.get(entryId) ?? null;
      const existingTrans = transMap.get(entryId);
      const translation: TranslationEntry = existingTrans ?? {
        entryId,
        locale: query.locale,
        translatedText: null,
        status: 'untranslated',
        updatedAt: new Date(0).toISOString(),
      };

      const isOrphaned = source === null;
      const isStale =
        source !== null &&
        translation.sourceHashAtTranslation !== undefined &&
        translation.sourceHashAtTranslation !== source.sourceHash;

      if (query.origin && source?.origin !== query.origin) {
        continue;
      }
      if (query.staleOnly && !isStale) {
        continue;
      }

      if (searchNeedle.length > 0) {
        const haystacks = [
          entryId,
          source?.sourceText ?? '',
          translation.translatedText ?? '',
          translation.notes ?? '',
        ];
        const matched = haystacks.some((h) =>
          h.toLowerCase().includes(searchNeedle),
        );
        if (!matched) {
          continue;
        }
      }

      statusCounts[translation.status] += 1;

      if (query.status && translation.status !== query.status) {
        continue;
      }

      allMatched.push({
        entryId,
        category,
        source,
        translation,
        isStale,
        isOrphaned,
      });
    }
  }

  const offset = Math.max(0, query.offset ?? 0);
  const limit = Math.max(1, Math.min(500, query.limit ?? 100));
  const paged = allMatched.slice(offset, offset + limit);

  return {
    total: allMatched.length,
    items: paged,
    statusCounts,
    categories: Array.from(availableCategories).sort(),
  };
}

export async function saveTranslationEntry(
  projectDir: string,
  input: SaveTranslationEntryInput,
): Promise<TranslationEntry> {
  const resolvedRoot = path.resolve(projectDir);
  const project = await openProject(resolvedRoot);
  if (!project.locales.includes(input.locale)) {
    throw new TranslationServiceError(
      'LOCALE_NOT_FOUND',
      `Locale "${input.locale}" is not configured in this project.`,
    );
  }

  // Load matching source hash if available
  let sourceHash: string | undefined;
  const extractedPath = resolveSafeProjectPath(
    resolvedRoot,
    `extracted/${input.category}.json`,
  );
  try {
    const extracted = await readJsonFile(
      extractedPath,
      ExtractedCategoryFileSchema,
    );
    const sourceEntry = extracted.entries.find((e) => e.id === input.entryId);
    sourceHash = sourceEntry?.sourceHash;
  } catch {
    sourceHash = undefined;
  }

  const transRelPath = `translations/${input.locale}/${input.category}.json`;
  const transAbsPath = resolveSafeProjectPath(resolvedRoot, transRelPath);

  let existingEntries: TranslationEntry[] = [];
  try {
    const file = await readJsonFile(
      transAbsPath,
      TranslationCategoryFileSchema,
    );
    existingEntries = file.entries;
  } catch {
    existingEntries = [];
  }

  const now = new Date().toISOString();
  const normalizedNotes =
    input.notes !== undefined && input.notes.trim().length > 0
      ? input.notes
      : undefined;

  const updatedEntry: TranslationEntry = TranslationEntrySchema.parse({
    entryId: input.entryId,
    locale: input.locale,
    translatedText: input.translatedText,
    status: input.status,
    sourceHashAtTranslation:
      input.translatedText !== null && sourceHash ? sourceHash : undefined,
    notes: normalizedNotes,
    updatedAt: now,
    updatedBy: input.updatedBy ?? 'manual',
  });

  const byId = new Map(existingEntries.map((e) => [e.entryId, e]));
  byId.set(updatedEntry.entryId, updatedEntry);

  const sortedEntries = Array.from(byId.values()).sort((a, b) =>
    a.entryId.localeCompare(b.entryId),
  );

  const validatedFile = TranslationCategoryFileSchema.parse({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    locale: input.locale,
    category: input.category,
    entries: sortedEntries,
  });

  await writeJsonAtomic(transAbsPath, validatedFile);
  return updatedEntry;
}

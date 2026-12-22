import fs from 'node:fs/promises';
import path from 'node:path';
import {
  findMatchingGlossaryTerms,
  listGlossaryTerms,
} from './glossaryService';
import {
  InterchangeError,
  parseCsvInterchange,
  parseJsonInterchange,
  parseXliffInterchange,
  serializeCsvInterchange,
  serializeXliffInterchange,
  type InterchangeRecord,
  type ParsedInterchangeResult,
} from './interchangeCodecs';
import { openProject } from './projectService';
import {
  CURRENT_SCHEMA_VERSION,
  ExtractedCategoryFileSchema,
  TranslationCategoryFileSchema,
  TranslationEntrySchema,
  isValidCategoryJsonFile,
  type GlossaryTerm,
  type SourceTextEntry,
  type TextCategory,
  type TextOrigin,
  type TranslationEntry,
  type TranslationStatus,
} from './schemas';
import {
  createBackupSnapshot,
  readJsonFile,
  resolveSafeProjectPath,
  writeJsonAtomic,
  writeTextAtomic,
} from './storage';
import {
  TranslationServiceError,
  getLocaleProfile,
  queryTranslationEntries,
} from './translationService';

export type ExportPackageFormat = 'json_package' | 'csv' | 'xliff';
export type ImportFileFormat = 'json' | 'csv' | 'xliff';

export interface GenerateExportPackageInput {
  readonly locale: string;
  readonly format: ExportPackageFormat;
  readonly outputDir: string;
  readonly category?: TextCategory;
  readonly origin?: TextOrigin;
  readonly status?: TranslationStatus;
}

export interface GenerateExportPackageResult {
  readonly outputDir: string;
  readonly format: ExportPackageFormat;
  readonly entryCount: number;
  readonly glossaryCount: number;
  readonly filesWritten: string[];
}

export interface PreviewImportInput {
  readonly locale: string;
  readonly filePath: string;
  readonly format?: ImportFileFormat;
}

export interface ImportUpdatePreview {
  readonly entryId: string;
  readonly category: TextCategory;
  readonly sourceText: string;
  readonly currentTranslatedText: string | null;
  readonly incomingTranslatedText: string | null;
  readonly currentStatus: TranslationStatus;
  readonly incomingStatus: TranslationStatus;
  readonly currentNotes?: string;
  readonly incomingNotes?: string;
  readonly isConflict: boolean;
}

export interface ImportPreviewResult {
  readonly filePath: string;
  readonly format: ImportFileFormat;
  readonly locale: string;
  readonly totalRecordsInFile: number;
  readonly updates: ImportUpdatePreview[];
  readonly conflictCount: number;
  readonly unchangedCount: number;
  readonly unknownIds: string[];
  readonly duplicateIds: string[];
  readonly warnings: string[];
}

export interface ApplyImportInput {
  readonly locale: string;
  readonly filePath: string;
  readonly format?: ImportFileFormat;
  readonly overwriteConflicts: boolean;
  readonly selectedEntryIds?: string[];
}

export interface ApplyImportResult {
  readonly appliedCount: number;
  readonly skippedConflicts: number;
  readonly backupDir: string | null;
  readonly updatedFiles: string[];
}

function buildInstructionsMarkdown(input: {
  readonly projectName: string;
  readonly locale: string;
  readonly localeDisplayName: string;
  readonly format: ExportPackageFormat;
  readonly dataFileName: string;
}): string {
  return `# Translation Package Instructions

- **Project:** ${input.projectName}
- **Target Game & Mod:** Tactics Ogre (SNES v1.2) + Chronicle Valkyria 1.66 (TO_CV2_v166)
- **Target Language:** ${input.localeDisplayName} (\`${input.locale}\`)
- **Primary File:** \`${input.dataFileName}\`
- **Glossary Reference:** \`glossary.json\`

## Rules for Translators, Editors, CAT Tools, and AI Agents

1. **Preserve every \`entryId\` verbatim.** Never rename, renumber, merge, or delete \`entryId\` values.
2. **Preserve all control-code and placeholder tokens verbatim** (for example: \`[VAR:PROTAGONIST]\`, \`[VAR:ORDER]\`, \`[ICON:SWEAT]\`, \`[ICON:HEART]\`, \`[ICON:FLAG]\`, and any \`[XX]\` / \`[PP:XX]\` byte tokens).
3. **Respect \`maxBytes\` constraints** when specified (especially CV2 fixed-stride names where space is limited).
4. **Follow \`glossary.json\`** for consistent character, class, item, skill, and location terminology. Terms marked \`doNotTranslate: true\` must remain unchanged.
5. **Update \`translatedText\` and \`status\`** (\`translated\`, \`in_review\`, \`approved\`, or \`untranslated\`). Do not add executable scripts or alter file structure.
6. When finished, import \`${input.dataFileName}\` back into the **Tactics Ogre – Chronicle Valkyria Translation Workbench** (Export & Import tab) to preview diffs and conflicts before applying changes.
`;
}

function detectImportFormat(
  filePath: string,
  explicit?: ImportFileFormat,
): ImportFileFormat {
  if (explicit) return explicit;
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.json') return 'json';
  if (ext === '.csv') return 'csv';
  if (ext === '.xlf' || ext === '.xliff') return 'xliff';
  throw new InterchangeError(
    'UNSUPPORTED_FORMAT',
    `Cannot determine import format from extension "${ext}". Supported formats: .json, .csv, .xlf, .xliff.`,
  );
}

function parseImportContent(
  format: ImportFileFormat,
  rawText: string,
): ParsedInterchangeResult {
  if (format === 'json') return parseJsonInterchange(rawText);
  if (format === 'csv') return parseCsvInterchange(rawText);
  return parseXliffInterchange(rawText);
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

export async function generateExportPackage(
  projectDir: string,
  input: GenerateExportPackageInput,
): Promise<GenerateExportPackageResult> {
  const resolvedRoot = path.resolve(projectDir);
  const project = await openProject(resolvedRoot);
  const localeProfile = await getLocaleProfile(resolvedRoot, input.locale);

  // Query all matching entries (paginate in chunks of 500 to cover full dataset)
  const records: InterchangeRecord[] = [];
  let offset = 0;
  while (true) {
    const page = await queryTranslationEntries(resolvedRoot, {
      locale: input.locale,
      category: input.category,
      origin: input.origin,
      status: input.status,
      offset,
      limit: 500,
    });
    for (const item of page.items) {
      records.push({
        entryId: item.entryId,
        category: item.category,
        sourceText: item.source?.sourceText ?? '',
        translatedText: item.translation.translatedText,
        status: item.translation.status,
        notes: item.translation.notes,
        maxBytes: item.source?.constraints?.maxBytes,
        controlCodes: item.source?.constraints?.controlCodes,
      });
    }
    offset += page.items.length;
    if (offset >= page.total || page.items.length === 0) {
      break;
    }
  }

  const allGlossary = await listGlossaryTerms(resolvedRoot);
  const matchedGlossaryMap = new Map<string, GlossaryTerm>();
  for (const rec of records) {
    if (!rec.sourceText) continue;
    for (const term of findMatchingGlossaryTerms(rec.sourceText, allGlossary)) {
      matchedGlossaryMap.set(term.id, term);
    }
  }
  const relevantGlossary =
    matchedGlossaryMap.size > 0
      ? Array.from(matchedGlossaryMap.values()).sort((a, b) =>
          a.id.localeCompare(b.id),
        )
      : allGlossary;

  const resolvedOutDir = path.resolve(input.outputDir);
  await fs.mkdir(resolvedOutDir, { recursive: true });

  const filesWritten: string[] = [];
  let dataFileName: string;

  if (input.format === 'json_package') {
    dataFileName = `translations-${input.locale}.json`;
    await writeJsonAtomic(path.join(resolvedOutDir, dataFileName), {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      project: {
        name: project.name,
        targetGame: project.targetGame.game,
        targetMod: project.targetGame.mod,
      },
      locale: input.locale,
      exportedAt: new Date().toISOString(),
      glossary: relevantGlossary,
      entries: records,
    });
    filesWritten.push(dataFileName);
  } else if (input.format === 'csv') {
    dataFileName = `translations-${input.locale}.csv`;
    await writeTextAtomic(
      path.join(resolvedOutDir, dataFileName),
      serializeCsvInterchange(records),
    );
    filesWritten.push(dataFileName);
  } else {
    dataFileName = `translations-${input.locale}.xlf`;
    await writeTextAtomic(
      path.join(resolvedOutDir, dataFileName),
      serializeXliffInterchange({ locale: input.locale, records }),
    );
    filesWritten.push(dataFileName);
  }

  await writeJsonAtomic(path.join(resolvedOutDir, 'glossary.json'), {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    terms: relevantGlossary,
  });
  filesWritten.push('glossary.json');

  await writeTextAtomic(
    path.join(resolvedOutDir, 'README_INSTRUCTIONS.md'),
    buildInstructionsMarkdown({
      projectName: project.name,
      locale: input.locale,
      localeDisplayName: localeProfile.displayName,
      format: input.format,
      dataFileName,
    }),
  );
  filesWritten.push('README_INSTRUCTIONS.md');

  return {
    outputDir: resolvedOutDir,
    format: input.format,
    entryCount: records.length,
    glossaryCount: relevantGlossary.length,
    filesWritten,
  };
}

export async function previewTranslationImport(
  projectDir: string,
  input: PreviewImportInput,
): Promise<ImportPreviewResult> {
  const resolvedRoot = path.resolve(projectDir);
  const project = await openProject(resolvedRoot);
  if (!project.locales.includes(input.locale)) {
    throw new TranslationServiceError(
      'LOCALE_NOT_FOUND',
      `Locale "${input.locale}" is not configured in this project.`,
    );
  }

  const resolvedFile = path.resolve(input.filePath);
  const format = detectImportFormat(resolvedFile, input.format);
  const rawText = await fs.readFile(resolvedFile, 'utf8');
  const parsed = parseImportContent(format, rawText);

  // Load all extracted source entries by ID
  const sourceById = new Map<string, SourceTextEntry>();
  const extractedFiles = await listJsonFiles(
    resolveSafeProjectPath(resolvedRoot, 'extracted'),
  );
  for (const fileName of extractedFiles) {
    const file = await readJsonFile(
      resolveSafeProjectPath(resolvedRoot, `extracted/${fileName}`),
      ExtractedCategoryFileSchema,
    );
    for (const entry of file.entries) {
      sourceById.set(entry.id, entry);
    }
  }

  // Load current locale translations by ID
  const transById = new Map<string, TranslationEntry>();
  const localeFiles = (
    await listJsonFiles(
      resolveSafeProjectPath(resolvedRoot, `translations/${input.locale}`),
    )
  ).filter(isValidCategoryJsonFile);
  for (const fileName of localeFiles) {
    const file = await readJsonFile(
      resolveSafeProjectPath(
        resolvedRoot,
        `translations/${input.locale}/${fileName}`,
      ),
      TranslationCategoryFileSchema,
    );
    for (const entry of file.entries) {
      transById.set(entry.entryId, entry);
    }
  }

  // Detect duplicate IDs inside import file first
  const idCounts = new Map<string, number>();
  for (const rec of parsed.records) {
    idCounts.set(rec.entryId, (idCounts.get(rec.entryId) ?? 0) + 1);
  }
  const duplicateSet = new Set<string>(
    Array.from(idCounts.entries())
      .filter(([, count]) => count > 1)
      .map(([id]) => id),
  );

  const updates: ImportUpdatePreview[] = [];
  const unknownIds: string[] = [];
  let unchangedCount = 0;
  let conflictCount = 0;

  for (const rec of parsed.records) {
    if (duplicateSet.has(rec.entryId)) {
      continue;
    }

    const source = sourceById.get(rec.entryId);
    if (!source) {
      unknownIds.push(rec.entryId);
      continue;
    }

    const current = transById.get(rec.entryId);
    const currentText = current?.translatedText ?? null;
    const currentStatus: TranslationStatus = current?.status ?? 'untranslated';
    const currentNotes = current?.notes;

    const incomingText = rec.translatedText;
    const incomingStatus: TranslationStatus =
      rec.status ?? (incomingText !== null ? 'translated' : 'untranslated');
    const incomingNotes = rec.notes !== undefined ? rec.notes : currentNotes;

    const changed =
      incomingText !== currentText ||
      incomingStatus !== currentStatus ||
      incomingNotes !== currentNotes;

    if (!changed) {
      unchangedCount += 1;
      continue;
    }

    const isConflict =
      currentText !== null &&
      incomingText !== null &&
      currentText !== incomingText;
    if (isConflict) {
      conflictCount += 1;
    }

    updates.push({
      entryId: rec.entryId,
      category: source.category,
      sourceText: source.sourceText,
      currentTranslatedText: currentText,
      incomingTranslatedText: incomingText,
      currentStatus,
      incomingStatus,
      currentNotes,
      incomingNotes,
      isConflict,
    });
  }

  return {
    filePath: resolvedFile,
    format,
    locale: input.locale,
    totalRecordsInFile: parsed.records.length,
    updates,
    conflictCount,
    unchangedCount,
    unknownIds: unknownIds.sort(),
    duplicateIds: Array.from(duplicateSet).sort(),
    warnings: parsed.warnings,
  };
}

export async function applyTranslationImport(
  projectDir: string,
  input: ApplyImportInput,
): Promise<ApplyImportResult> {
  const resolvedRoot = path.resolve(projectDir);
  const preview = await previewTranslationImport(resolvedRoot, {
    locale: input.locale,
    filePath: input.filePath,
    format: input.format,
  });

  const selectedSet = input.selectedEntryIds
    ? new Set(input.selectedEntryIds)
    : null;

  const approvedUpdates: ImportUpdatePreview[] = [];
  let skippedConflicts = 0;

  for (const update of preview.updates) {
    if (selectedSet && !selectedSet.has(update.entryId)) {
      continue;
    }
    if (update.isConflict && !input.overwriteConflicts) {
      skippedConflicts += 1;
      continue;
    }
    approvedUpdates.push(update);
  }

  if (approvedUpdates.length === 0) {
    return {
      appliedCount: 0,
      skippedConflicts,
      backupDir: null,
      updatedFiles: [],
    };
  }

  // Group updates by category
  const byCategory = new Map<TextCategory, ImportUpdatePreview[]>();
  for (const update of approvedUpdates) {
    const list = byCategory.get(update.category) ?? [];
    list.push(update);
    byCategory.set(update.category, list);
  }

  const affectedRelPaths = Array.from(byCategory.keys())
    .sort()
    .map((cat) => `translations/${input.locale}/${cat}.json`);

  const backup = await createBackupSnapshot(
    resolvedRoot,
    affectedRelPaths,
    `import-${preview.format}-${input.locale}`,
  );

  const now = new Date().toISOString();

  for (const [category, catUpdates] of byCategory.entries()) {
    const sourceFile = await readJsonFile(
      resolveSafeProjectPath(resolvedRoot, `extracted/${category}.json`),
      ExtractedCategoryFileSchema,
    );
    const sourceHashById = new Map(
      sourceFile.entries.map((e) => [e.id, e.sourceHash]),
    );

    const transRelPath = `translations/${input.locale}/${category}.json`;
    const transAbsPath = resolveSafeProjectPath(resolvedRoot, transRelPath);
    let existingEntries: TranslationEntry[] = [];
    try {
      const existingFile = await readJsonFile(
        transAbsPath,
        TranslationCategoryFileSchema,
      );
      existingEntries = existingFile.entries;
    } catch {
      existingEntries = [];
    }

    const byId = new Map(existingEntries.map((e) => [e.entryId, e]));
    for (const u of catUpdates) {
      const sourceHash = sourceHashById.get(u.entryId);
      const nextEntry = TranslationEntrySchema.parse({
        entryId: u.entryId,
        locale: input.locale,
        translatedText: u.incomingTranslatedText,
        status: u.incomingStatus,
        sourceHashAtTranslation:
          u.incomingTranslatedText !== null && sourceHash
            ? sourceHash
            : undefined,
        notes:
          u.incomingNotes && u.incomingNotes.trim().length > 0
            ? u.incomingNotes
            : undefined,
        updatedAt: now,
        updatedBy: `import:${preview.format}`,
      });
      byId.set(u.entryId, nextEntry);
    }

    const validatedFile = TranslationCategoryFileSchema.parse({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      locale: input.locale,
      category,
      entries: Array.from(byId.values()).sort((a, b) =>
        a.entryId.localeCompare(b.entryId),
      ),
    });

    await writeJsonAtomic(transAbsPath, validatedFile);
  }

  return {
    appliedCount: approvedUpdates.length,
    skippedConflicts,
    backupDir: backup.backupDir,
    updatedFiles: affectedRelPaths,
  };
}

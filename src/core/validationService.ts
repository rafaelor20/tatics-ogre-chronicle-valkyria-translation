import fs from 'node:fs/promises';
import path from 'node:path';
import {
  encodeCompactLocalizedToCv2Text,
  encodeLocalizedToCv2Text,
  extractControlCodes,
} from '../adapters/toCv2TextCodec';
import { openProject } from './projectService';
import {
  ExtractedCategoryFileSchema,
  LocaleProfileSchema,
  TranslationCategoryFileSchema,
  isValidCategoryJsonFile,
  type LocaleProfile,
  type SourceTextEntry,
  type TextCategory,
  type TranslationEntry,
  type ValidationIssue,
} from './schemas';
import { readJsonFile, resolveSafeProjectPath } from './storage';
import { TranslationServiceError } from './translationService';

export interface RunValidationInput {
  readonly locale: string;
  readonly category?: TextCategory;
}

export interface ValidationReport {
  readonly locale: string;
  readonly scope: TextCategory | 'full';
  readonly validatedAt: string;
  readonly buildable: boolean;
  readonly blockingErrorCount: number;
  readonly warningCount: number;
  readonly issues: ValidationIssue[];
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

function stripControlCodeTokens(text: string): string {
  return text.replaceAll(
    /\[(?:VAR:[A-Z0-9_]+|ICON:[A-Z0-9_]+|[0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2})?)\]/g,
    '',
  );
}

function multisetEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((val, idx) => val === sortedB[idx]);
}

export async function runProjectValidation(
  projectDir: string,
  input: RunValidationInput,
): Promise<ValidationReport> {
  const resolvedRoot = path.resolve(projectDir);
  const project = await openProject(resolvedRoot);
  if (!project.locales.includes(input.locale)) {
    throw new TranslationServiceError(
      'LOCALE_NOT_FOUND',
      `Locale "${input.locale}" is not configured in this project.`,
    );
  }

  const issues: ValidationIssue[] = [];
  let issueSeq = 1;
  const pushIssue = (issue: Omit<ValidationIssue, 'id'>) => {
    issues.push({
      id: `val-${String(issueSeq).padStart(5, '0')}`,
      ...issue,
    });
    issueSeq += 1;
  };

  // 1. Validate locale profile
  const localeProfileRel = `translations/${input.locale}/locale.json`;
  let localeProfile: LocaleProfile | null = null;
  try {
    localeProfile = await readJsonFile(
      resolveSafeProjectPath(resolvedRoot, localeProfileRel),
      LocaleProfileSchema,
    );
  } catch (error) {
    pushIssue({
      severity: 'error',
      code: 'SCHEMA_INVALID',
      filePath: localeProfileRel,
      message:
        error instanceof Error
          ? error.message
          : 'Locale profile failed schema validation.',
    });
  }

  // 2. Load extracted source files
  const extractedDir = resolveSafeProjectPath(resolvedRoot, 'extracted');
  const extractedFiles = await listJsonFiles(extractedDir);
  const sourceByCategory = new Map<
    TextCategory,
    Map<string, SourceTextEntry>
  >();

  for (const fileName of extractedFiles) {
    const relPath = `extracted/${fileName}`;
    try {
      const parsed = await readJsonFile(
        resolveSafeProjectPath(resolvedRoot, relPath),
        ExtractedCategoryFileSchema,
      );
      if (input.category && parsed.category !== input.category) {
        continue;
      }
      sourceByCategory.set(
        parsed.category,
        new Map(parsed.entries.map((entry) => [entry.id, entry])),
      );
    } catch (error) {
      pushIssue({
        severity: 'error',
        code: 'SCHEMA_INVALID',
        filePath: relPath,
        message:
          error instanceof Error
            ? error.message
            : 'Extracted source file failed validation.',
      });
    }
  }

  // 3. Load and validate translation files
  const localeDir = resolveSafeProjectPath(
    resolvedRoot,
    `translations/${input.locale}`,
  );
  const translationFiles = (await listJsonFiles(localeDir)).filter(
    isValidCategoryJsonFile,
  );

  const transByCategory = new Map<
    TextCategory,
    { relPath: string; entries: Map<string, TranslationEntry> }
  >();

  for (const fileName of translationFiles) {
    const relPath = `translations/${input.locale}/${fileName}`;
    if (input.category && fileName !== `${input.category}.json`) {
      continue;
    }
    try {
      const parsed = await readJsonFile(
        resolveSafeProjectPath(resolvedRoot, relPath),
        TranslationCategoryFileSchema,
      );
      transByCategory.set(parsed.category, {
        relPath,
        entries: new Map(parsed.entries.map((e) => [e.entryId, e])),
      });
    } catch (error) {
      pushIssue({
        severity: 'error',
        code: 'SCHEMA_INVALID',
        filePath: relPath,
        message:
          error instanceof Error
            ? error.message
            : 'Translation file failed validation.',
      });
    }
  }

  // 4. Validate entries across categories
  const categories = Array.from(
    new Set<TextCategory>([
      ...sourceByCategory.keys(),
      ...transByCategory.keys(),
    ]),
  ).sort();

  const allowedCharSet = localeProfile?.characterTable.allowedCharacters
    ? new Set(Array.from(localeProfile.characterTable.allowedCharacters))
    : null;

  for (const category of categories) {
    const sourceMap = sourceByCategory.get(category) ?? new Map();
    const transBundle = transByCategory.get(category);
    const transMap = transBundle?.entries ?? new Map();
    const relPath =
      transBundle?.relPath ?? `translations/${input.locale}/${category}.json`;

    // Check orphaned translations not in extracted/
    for (const [entryId] of transMap.entries()) {
      if (!sourceMap.has(entryId)) {
        pushIssue({
          severity: 'warning',
          code: 'ORPHANED_TRANSLATION',
          entryId,
          filePath: relPath,
          message: `Translation entry "${entryId}" does not exist in extracted/${category}.json.`,
        });
      }
    }

    // Check every source entry against its translation
    for (const [entryId, source] of sourceMap.entries()) {
      const translation = transMap.get(entryId);

      if (translation?.status === 'error') {
        pushIssue({
          severity: 'error',
          code: 'ENTRY_MARKED_ERROR',
          entryId,
          filePath: relPath,
          message: `Entry "${entryId}" is marked with status "error" and must be resolved before compilation.`,
        });
      }

      const translatedText = translation?.translatedText ?? null;
      if (translatedText === null || translation?.status === 'untranslated') {
        if (localeProfile?.validationRules.warnOnUntranslated ?? true) {
          pushIssue({
            severity: 'warning',
            code: 'MISSING_TRANSLATION',
            entryId,
            filePath: relPath,
            message: `Entry "${entryId}" is untranslated and will keep original text unless translated.`,
          });
        }
        continue;
      }

      if (
        translation?.sourceHashAtTranslation &&
        translation.sourceHashAtTranslation !== source.sourceHash
      ) {
        pushIssue({
          severity: 'warning',
          code: 'STALE_TRANSLATION',
          entryId,
          filePath: relPath,
          message: `Source text for "${entryId}" changed after this translation was saved.`,
        });
      }

      // Control-code & placeholder parity
      if (localeProfile?.validationRules.enforceControlCodeParity ?? true) {
        const expectedCodes =
          source.constraints?.controlCodes ??
          extractControlCodes(source.sourceText);
        const actualCodes = extractControlCodes(translatedText);
        if (!multisetEqual(expectedCodes, actualCodes)) {
          pushIssue({
            severity: 'error',
            code: 'CONTROL_CODE_MISMATCH',
            entryId,
            filePath: relPath,
            message: `Control code mismatch for "${entryId}". Expected [${expectedCodes.join(', ')}], found [${actualCodes.join(', ')}].`,
          });
        }
      }

      // Character validation
      const allowNewline = source.location.compression === 'to_cv2_mode4';
      if (allowedCharSet) {
        const stripped = stripControlCodeTokens(translatedText).replaceAll(
          '\n',
          '',
        );
        const invalidChars = Array.from(
          new Set(Array.from(stripped).filter((ch) => !allowedCharSet.has(ch))),
        );
        if (invalidChars.length > 0) {
          pushIssue({
            severity: 'error',
            code: 'INVALID_CHARACTER',
            entryId,
            filePath: relPath,
            message: `Disallowed character(s) in "${entryId}": ${invalidChars.map((c) => `"${c}"`).join(', ')}.`,
          });
        }
      } else {
        const encoded = encodeLocalizedToCv2Text(translatedText, {
          allowNewline,
        });
        if (encoded.unknownChars.length > 0) {
          const unique = Array.from(new Set(encoded.unknownChars));
          pushIssue({
            severity: 'error',
            code: 'INVALID_CHARACTER',
            entryId,
            filePath: relPath,
            message: `Character(s) not present in TO_CV2 character table for "${entryId}": ${unique.map((c) => `"${c}"`).join(', ')}.`,
          });
        }
      }

      // Byte limit validation (matches ToCv2InsertionAdapter's 20-slot <0xF0 compact Latin encoding)
      const maxBytes =
        source.constraints?.maxBytes ??
        localeProfile?.textLimits.defaultMaxBytes;
      if (
        maxBytes !== undefined &&
        (localeProfile?.validationRules.enforceByteLimits ?? true)
      ) {
        const encodedBytes = allowedCharSet
          ? new TextEncoder().encode(translatedText).length
          : encodeCompactLocalizedToCv2Text(translatedText, { allowNewline })
              .bytes.length;
        if (encodedBytes > maxBytes) {
          pushIssue({
            severity: 'error',
            code: 'BYTE_LIMIT_EXCEEDED',
            entryId,
            filePath: relPath,
            message: `Encoded length for "${entryId}" is ${encodedBytes} bytes, exceeding limit of ${maxBytes} bytes.`,
          });
        }
      }

      // Line limit validation
      const maxLines =
        source.constraints?.maxLines ??
        localeProfile?.textLimits.defaultMaxLines;
      if (maxLines !== undefined) {
        const lineCount = translatedText.split('\n').length;
        if (lineCount > maxLines) {
          pushIssue({
            severity: 'warning',
            code: 'LINE_LIMIT_EXCEEDED',
            entryId,
            filePath: relPath,
            message: `Entry "${entryId}" has ${lineCount} lines, exceeding recommended limit of ${maxLines}.`,
          });
        }
      }
    }
  }

  let blockingErrorCount = 0;
  let warningCount = 0;
  for (const issue of issues) {
    if (issue.severity === 'error') blockingErrorCount += 1;
    else warningCount += 1;
  }

  return {
    locale: input.locale,
    scope: input.category ?? 'full',
    validatedAt: new Date().toISOString(),
    buildable: blockingErrorCount === 0,
    blockingErrorCount,
    warningCount,
    issues,
  };
}

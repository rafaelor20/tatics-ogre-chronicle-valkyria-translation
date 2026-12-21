import { describe, expect, it } from 'vitest';
import {
  BuildManifestSchema,
  CURRENT_SCHEMA_VERSION,
  ExtractedCategoryFileSchema,
  GlossaryFileSchema,
  LocaleProfileSchema,
  ProjectSchema,
  SourceTextEntrySchema,
  TranslationCategoryFileSchema,
  TranslationEntrySchema,
  ValidationIssueSchema,
  exportDomainJsonSchemas,
} from '../../src/core/schemas';

const VALID_SHA256 =
  'e5f123142d3239da71be8cee1891f92b8074dea8324186562c5ff3144fa76cd3';

describe('core domain schemas', () => {
  it('validates a canonical Project document and rejects mismatched defaultLocale', () => {
    const validProject = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: 'proj-to-cv2-en',
      name: 'Tactics Ogre CV2 Localization',
      createdAt: '2026-12-21T17:00:00.000Z',
      updatedAt: '2026-12-21T17:00:00.000Z',
      targetGame: {
        game: 'Tactics Ogre (SNES v1.2)',
        mod: 'Chronicle Valkyria 1.66 (TO_CV2_v166)',
      },
      sourceFiles: {},
      locales: ['en'],
      defaultLocale: 'en',
      externalApps: [],
      toolConfig: {
        patchFormats: ['bps'],
        patchTargetMode: 'cv2_patched_rom',
      },
    };

    expect(ProjectSchema.parse(validProject)).toEqual(validProject);

    const invalidDefaultLocale = { ...validProject, defaultLocale: 'pt-BR' };
    expect(() => ProjectSchema.parse(invalidDefaultLocale)).toThrow();

    const blankName = { ...validProject, name: '   ' };
    expect(() => ProjectSchema.parse(blankName)).toThrow();
  });

  it('validates SourceTextEntry and ExtractedCategoryFile and rejects duplicate IDs', () => {
    const entry = {
      id: 'classes.cv2.00cf',
      category: 'classes' as const,
      origin: 'mod_cv2' as const,
      sourceText: 'パラディン',
      location: {
        region: 'cv2_extended_class_names',
        offsetHex: '0x306240',
        tableIndex: 0xcf,
        encodingProfile: 'to_cv2_jp',
      },
      constraints: {
        maxBytes: 16,
      },
      sourceHash: VALID_SHA256,
    };

    expect(SourceTextEntrySchema.parse(entry)).toEqual(entry);

    const file = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      category: 'classes' as const,
      extractedAt: '2026-12-21T17:00:00.000Z',
      entries: [entry],
    };
    expect(ExtractedCategoryFileSchema.parse(file)).toEqual(file);

    const duplicateFile = { ...file, entries: [entry, entry] };
    expect(() => ExtractedCategoryFileSchema.parse(duplicateFile)).toThrow();
  });

  it('validates TranslationEntry and TranslationCategoryFile and enforces locale consistency', () => {
    const entry = {
      entryId: 'classes.cv2.00cf',
      locale: 'en',
      translatedText: 'Paladin',
      status: 'translated' as const,
      sourceHashAtTranslation: VALID_SHA256,
      notes: 'Matches CV2 readme class name',
      updatedAt: '2026-12-21T17:05:00.000Z',
      updatedBy: 'manual',
    };

    expect(TranslationEntrySchema.parse(entry)).toEqual(entry);

    const file = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      locale: 'en',
      category: 'classes' as const,
      entries: [entry],
    };
    expect(TranslationCategoryFileSchema.parse(file)).toEqual(file);

    const mismatchedLocaleFile = { ...file, locale: 'pt-BR' };
    expect(() =>
      TranslationCategoryFileSchema.parse(mismatchedLocaleFile),
    ).toThrow();

    const duplicateEntryFile = { ...file, entries: [entry, entry] };
    expect(() =>
      TranslationCategoryFileSchema.parse(duplicateEntryFile),
    ).toThrow();
  });

  it('validates LocaleProfile, GlossaryFile, ValidationIssue, and BuildManifest', () => {
    const localeProfile = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      locale: 'en',
      displayName: 'English',
      characterTable: {
        profileName: 'to_cv2_latin_pending',
        notes: 'Full-width Latin uses 2 bytes; VWF pending Milestone 3/8.',
      },
      fontRequirements: {
        requiresCustomFont: true,
        notes: 'Investigate half-width or VWF font table for English menus.',
      },
      textLimits: {},
      validationRules: {
        enforceControlCodeParity: true,
        enforceByteLimits: true,
        warnOnUntranslated: true,
      },
    };
    expect(LocaleProfileSchema.parse(localeProfile)).toEqual(localeProfile);

    const glossary = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      terms: [
        {
          id: 'term.denim',
          sourceTerm: 'デニム',
          category: 'character',
          translations: { en: ['Denam', 'Denim'] },
          notes: 'Protagonist default name',
          doNotTranslate: false,
        },
      ],
    };
    expect(GlossaryFileSchema.parse(glossary)).toEqual(glossary);

    const issue = {
      id: 'issue-1',
      severity: 'error' as const,
      code: 'CONTROL_CODE_MISMATCH',
      entryId: 'events.0001.0001',
      filePath: 'translations/en/events.json',
      message: 'Missing protagonist placeholder [18:0D] in translated text.',
    };
    expect(ValidationIssueSchema.parse(issue)).toEqual(issue);

    const manifest = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      buildId: '20261221-170000-en',
      createdAt: '2026-12-21T17:00:00.000Z',
      locale: 'en',
      patchTargetMode: 'cv2_patched_rom' as const,
      inputs: {
        baseRomSha256: VALID_SHA256,
        modPatchSha256: VALID_SHA256,
        translationsSnapshotHash: VALID_SHA256,
      },
      adapters: [
        {
          name: 'ips-patcher',
          version: '0.1.0',
          parameters: {},
        },
      ],
      validationSummary: {
        blockingErrors: 0,
        warnings: 2,
      },
      outputs: {
        testRomPath: 'builds/20261221-170000-en/tactics-ogre-cv2-en.sfc',
        testRomSha256: VALID_SHA256,
        patches: [
          {
            format: 'bps' as const,
            path: 'patches/tactics-ogre-cv2-en.bps',
            sha256: VALID_SHA256,
          },
        ],
      },
      status: 'succeeded' as const,
      logPath: 'builds/20261221-170000-en/build.log',
    };
    expect(BuildManifestSchema.parse(manifest)).toEqual(manifest);
  });

  it('exports JSON Schema documents for every open project file format', () => {
    const schemas = exportDomainJsonSchemas();

    expect(Object.keys(schemas).sort()).toEqual([
      'build-manifest.schema.json',
      'extracted-category.schema.json',
      'glossary.schema.json',
      'locale-profile.schema.json',
      'project.schema.json',
      'translation-category.schema.json',
    ]);

    for (const schema of Object.values(schemas)) {
      expect(schema).toHaveProperty('type', 'object');
      expect(schema).toHaveProperty('properties');
    }
  });
});

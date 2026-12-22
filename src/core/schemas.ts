import { z } from 'zod';
import { WORKBENCH_INFO } from './appInfo';

export const CURRENT_SCHEMA_VERSION = 1 as const;

const NonEmptyStringSchema = z.string().trim().min(1);
const Sha256HexSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/i, 'Expected 64-char SHA-256 hex digest');
const HexOffsetSchema = z
  .string()
  .regex(/^0x[0-9a-f]+$/i, 'Expected hexadecimal offset (e.g. 0x306240)');
const IsoDateTimeSchema = z.iso.datetime();
export const LocaleTagSchema = z
  .string()
  .regex(
    /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/,
    'Expected valid BCP 47 locale tag (e.g. en, pt-BR)',
  );

export const TextCategorySchema = z.enum([
  'dialogue',
  'events',
  'characters',
  'classes',
  'items',
  'skills_sp',
  'help_text',
  'menus',
  'messages',
  'uncategorized',
]);

const VALID_CATEGORY_JSON_FILES = new Set<string>(
  TextCategorySchema.options.map((category) => `${category}.json`),
);

export function isValidCategoryJsonFile(fileName: string): boolean {
  return VALID_CATEGORY_JSON_FILES.has(fileName);
}

export const TextOriginSchema = z.enum(['vanilla', 'mod_cv2', 'mod_modified']);

export const TranslationStatusSchema = z.enum([
  'untranslated',
  'translated',
  'in_review',
  'approved',
  'error',
]);

export const ValidationSeveritySchema = z.enum(['error', 'warning']);

export const PatchFormatSchema = z.enum(['bps', 'ips']);

export const PatchTargetModeSchema = z.enum([
  'cv2_patched_rom',
  'clean_base_rom',
]);

export const SourceLocationSchema = z.object({
  region: NonEmptyStringSchema,
  offsetHex: HexOffsetSchema,
  pointerAddressHex: HexOffsetSchema.optional(),
  tableIndex: z.number().int().nonnegative().optional(),
  compression: NonEmptyStringSchema.optional(),
  encodingProfile: NonEmptyStringSchema.optional(),
});

export const TextConstraintsSchema = z.object({
  maxBytes: z.number().int().positive().optional(),
  maxChars: z.number().int().positive().optional(),
  maxLines: z.number().int().positive().optional(),
  maxLineWidthPx: z.number().int().positive().optional(),
  encodingProfile: NonEmptyStringSchema.optional(),
  controlCodes: z.array(NonEmptyStringSchema).optional(),
});

export const EntryContextSchema = z.object({
  speaker: NonEmptyStringSchema.optional(),
  eventId: NonEmptyStringSchema.optional(),
  screen: NonEmptyStringSchema.optional(),
  notes: z.string().optional(),
});

export const SourceTextEntrySchema = z.object({
  id: NonEmptyStringSchema,
  category: TextCategorySchema,
  origin: TextOriginSchema,
  sourceText: z.string(),
  location: SourceLocationSchema,
  constraints: TextConstraintsSchema.optional(),
  context: EntryContextSchema.optional(),
  sourceHash: Sha256HexSchema,
});

export const ExtractedCategoryFileSchema = z
  .object({
    schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
    category: TextCategorySchema,
    extractedAt: IsoDateTimeSchema,
    entries: z.array(SourceTextEntrySchema),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of file.entries.entries()) {
      if (entry.category !== file.category) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'category'],
          message: `Entry category "${entry.category}" does not match file category "${file.category}".`,
        });
      }
      if (seen.has(entry.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'id'],
          message: `Duplicate source entry ID "${entry.id}".`,
        });
      }
      seen.add(entry.id);
    }
  });

export const TranslationEntrySchema = z.object({
  entryId: NonEmptyStringSchema,
  locale: LocaleTagSchema,
  translatedText: z.string().nullable(),
  status: TranslationStatusSchema,
  sourceHashAtTranslation: Sha256HexSchema.optional(),
  notes: z.string().optional(),
  updatedAt: IsoDateTimeSchema,
  updatedBy: NonEmptyStringSchema.optional(),
});

export const TranslationCategoryFileSchema = z
  .object({
    schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
    locale: LocaleTagSchema,
    category: TextCategorySchema,
    entries: z.array(TranslationEntrySchema),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of file.entries.entries()) {
      if (entry.locale !== file.locale) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'locale'],
          message: `Entry locale "${entry.locale}" does not match file locale "${file.locale}".`,
        });
      }
      if (seen.has(entry.entryId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'entryId'],
          message: `Duplicate translation entryId "${entry.entryId}".`,
        });
      }
      seen.add(entry.entryId);
    }
  });

export const LocaleProfileSchema = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  locale: LocaleTagSchema,
  displayName: NonEmptyStringSchema,
  characterTable: z.object({
    profileName: NonEmptyStringSchema,
    tablePath: NonEmptyStringSchema.optional(),
    allowedCharacters: z.string().optional(),
    notes: z.string().optional(),
  }),
  fontRequirements: z.object({
    requiresCustomFont: z.boolean(),
    notes: z.string().optional(),
  }),
  textLimits: z.object({
    defaultMaxBytes: z.number().int().positive().optional(),
    defaultMaxCharsPerLine: z.number().int().positive().optional(),
    defaultMaxLines: z.number().int().positive().optional(),
  }),
  validationRules: z.object({
    enforceControlCodeParity: z.boolean(),
    enforceByteLimits: z.boolean(),
    warnOnUntranslated: z.boolean(),
  }),
});

export const GlossaryTermSchema = z.object({
  id: NonEmptyStringSchema,
  sourceTerm: NonEmptyStringSchema,
  category: NonEmptyStringSchema.optional(),
  translations: z.record(LocaleTagSchema, z.array(NonEmptyStringSchema)),
  notes: z.string().optional(),
  doNotTranslate: z.boolean(),
});

export const GlossaryFileSchema = z
  .object({
    schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
    terms: z.array(GlossaryTermSchema),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (const [index, term] of file.terms.entries()) {
      if (seen.has(term.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['terms', index, 'id'],
          message: `Duplicate glossary term ID "${term.id}".`,
        });
      }
      seen.add(term.id);
    }
  });

export const ValidationIssueSchema = z.object({
  id: NonEmptyStringSchema,
  severity: ValidationSeveritySchema,
  code: NonEmptyStringSchema,
  entryId: NonEmptyStringSchema.optional(),
  filePath: NonEmptyStringSchema,
  message: NonEmptyStringSchema,
});

export const BuildManifestSchema = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  buildId: NonEmptyStringSchema,
  createdAt: IsoDateTimeSchema,
  locale: LocaleTagSchema,
  patchTargetMode: PatchTargetModeSchema,
  inputs: z.object({
    baseRomSha256: Sha256HexSchema,
    modPatchSha256: Sha256HexSchema,
    translationsSnapshotHash: Sha256HexSchema,
  }),
  adapters: z.array(
    z.object({
      name: NonEmptyStringSchema,
      version: NonEmptyStringSchema,
      parameters: z.record(z.string(), z.unknown()),
    }),
  ),
  validationSummary: z.object({
    blockingErrors: z.number().int().nonnegative(),
    warnings: z.number().int().nonnegative(),
  }),
  outputs: z.object({
    testRomPath: NonEmptyStringSchema.optional(),
    testRomSha256: Sha256HexSchema.optional(),
    patches: z.array(
      z.object({
        format: PatchFormatSchema,
        path: NonEmptyStringSchema,
        sha256: Sha256HexSchema,
      }),
    ),
  }),
  status: z.enum(['succeeded', 'failed']),
  logPath: NonEmptyStringSchema,
});

export const RegisteredBaseRomSchema = z.object({
  path: NonEmptyStringSchema,
  sha256: Sha256HexSchema,
  sizeBytes: z.number().int().positive(),
  hasSmcHeader: z.boolean(),
  romVersion: NonEmptyStringSchema,
  verified: z.boolean(),
  verifiedAt: IsoDateTimeSchema,
});

export const RegisteredModPatchSchema = z.object({
  path: NonEmptyStringSchema,
  sha256: Sha256HexSchema,
  sizeBytes: z.number().int().positive(),
  modVersion: NonEmptyStringSchema,
  verified: z.boolean(),
  verifiedAt: IsoDateTimeSchema,
});

export const ExternalAppConfigSchema = z.object({
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  executablePath: NonEmptyStringSchema,
  argsTemplate: z.array(z.string()),
});

export const ProjectSchema = z
  .object({
    schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
    id: NonEmptyStringSchema,
    name: NonEmptyStringSchema,
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
    targetGame: z.object({
      game: z.literal(WORKBENCH_INFO.targetGame),
      mod: z.literal(WORKBENCH_INFO.targetMod),
    }),
    sourceFiles: z.object({
      baseRom: RegisteredBaseRomSchema.optional(),
      modPatch: RegisteredModPatchSchema.optional(),
      modDirectoryPath: NonEmptyStringSchema.optional(),
    }),
    locales: z.array(LocaleTagSchema).min(1),
    defaultLocale: LocaleTagSchema,
    externalApps: z.array(ExternalAppConfigSchema),
    toolConfig: z.object({
      patchFormats: z.array(PatchFormatSchema).min(1),
      patchTargetMode: PatchTargetModeSchema,
    }),
  })
  .superRefine((project, ctx) => {
    const uniqueLocales = new Set(project.locales);
    if (uniqueLocales.size !== project.locales.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['locales'],
        message: 'Project locales must not contain duplicates.',
      });
    }
    if (!uniqueLocales.has(project.defaultLocale)) {
      ctx.addIssue({
        code: 'custom',
        path: ['defaultLocale'],
        message: `defaultLocale "${project.defaultLocale}" must be included in locales.`,
      });
    }
  });

export type TextCategory = z.infer<typeof TextCategorySchema>;
export type TextOrigin = z.infer<typeof TextOriginSchema>;
export type TranslationStatus = z.infer<typeof TranslationStatusSchema>;
export type ValidationSeverity = z.infer<typeof ValidationSeveritySchema>;
export type PatchFormat = z.infer<typeof PatchFormatSchema>;
export type PatchTargetMode = z.infer<typeof PatchTargetModeSchema>;
export type SourceTextEntry = z.infer<typeof SourceTextEntrySchema>;
export type ExtractedCategoryFile = z.infer<typeof ExtractedCategoryFileSchema>;
export type TranslationEntry = z.infer<typeof TranslationEntrySchema>;
export type TranslationCategoryFile = z.infer<
  typeof TranslationCategoryFileSchema
>;
export type LocaleProfile = z.infer<typeof LocaleProfileSchema>;
export type GlossaryTerm = z.infer<typeof GlossaryTermSchema>;
export type GlossaryFile = z.infer<typeof GlossaryFileSchema>;
export type ValidationIssue = z.infer<typeof ValidationIssueSchema>;
export type BuildManifest = z.infer<typeof BuildManifestSchema>;
export type ExternalAppConfig = z.infer<typeof ExternalAppConfigSchema>;
export type Project = z.infer<typeof ProjectSchema>;

export function exportDomainJsonSchemas(): Record<
  string,
  Record<string, unknown>
> {
  return {
    'project.schema.json': z.toJSONSchema(ProjectSchema) as Record<
      string,
      unknown
    >,
    'extracted-category.schema.json': z.toJSONSchema(
      ExtractedCategoryFileSchema,
    ) as Record<string, unknown>,
    'translation-category.schema.json': z.toJSONSchema(
      TranslationCategoryFileSchema,
    ) as Record<string, unknown>,
    'locale-profile.schema.json': z.toJSONSchema(LocaleProfileSchema) as Record<
      string,
      unknown
    >,
    'glossary.schema.json': z.toJSONSchema(GlossaryFileSchema) as Record<
      string,
      unknown
    >,
    'build-manifest.schema.json': z.toJSONSchema(BuildManifestSchema) as Record<
      string,
      unknown
    >,
  };
}

import { z } from 'zod';
import { ExternalToolError } from '../adapters/externalToolRunner';
import { ExtractionError } from '../adapters/extractionAdapter';
import { InsertionError } from '../adapters/insertionAdapter';
import { PatchError } from '../adapters/patchAdapter';
import { BuildError } from './buildService';
import { InterchangeError } from './interchangeCodecs';
import { ProjectServiceError } from './projectService';
import {
  ExternalAppConfigSchema,
  GlossaryTermSchema,
  LocaleProfileSchema,
  LocaleTagSchema,
  PatchFormatSchema,
  PatchTargetModeSchema,
  TextCategorySchema,
  TextOriginSchema,
  TranslationStatusSchema,
} from './schemas';
import { PathSecurityError, StorageError } from './storage';
import { TranslationServiceError } from './translationService';

export interface IpcErrorPayload {
  readonly code: string;
  readonly message: string;
}

export type IpcResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: IpcErrorPayload };

export const CreateProjectRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  name: z.string().trim().min(1),
});

export const ProjectDirRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
});

export const RegisterBaseRomRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  romFilePath: z.string().trim().min(1),
});

export const RegisterModPatchRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  patchFilePath: z.string().trim().min(1),
  modDirectoryPath: z.string().trim().min(1).optional(),
});

export const PickFileRequestSchema = z.object({
  title: z.string().trim().min(1),
  extensions: z.array(z.string().trim().min(1)).optional(),
});

export const AddLocaleRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  locale: LocaleTagSchema,
  displayName: z.string().trim().min(1),
});

export const LocaleRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  locale: LocaleTagSchema,
});

export const UpdateLocaleProfileRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  locale: LocaleTagSchema,
  patch: LocaleProfileSchema.omit({
    schemaVersion: true,
    locale: true,
  }).partial(),
});

export const QueryTranslationsRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  locale: LocaleTagSchema,
  category: TextCategorySchema.optional(),
  origin: TextOriginSchema.optional(),
  status: TranslationStatusSchema.optional(),
  search: z.string().optional(),
  staleOnly: z.boolean().optional(),
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().max(500).optional(),
});

export const SaveTranslationEntryRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  locale: LocaleTagSchema,
  category: TextCategorySchema,
  entryId: z.string().trim().min(1),
  translatedText: z.string().nullable(),
  status: TranslationStatusSchema,
  notes: z.string().optional(),
});

export const ListGlossaryRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  search: z.string().optional(),
  category: z.string().optional(),
});

export const UpsertGlossaryRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  term: GlossaryTermSchema,
});

export const DeleteGlossaryRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  termId: z.string().trim().min(1),
});

export const UpdateProjectSettingsRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  patch: z.object({
    name: z.string().trim().min(1).optional(),
    defaultLocale: LocaleTagSchema.optional(),
    externalApps: z.array(ExternalAppConfigSchema).optional(),
    toolConfig: z
      .object({
        patchFormats: z.array(PatchFormatSchema).min(1),
        patchTargetMode: PatchTargetModeSchema,
      })
      .optional(),
  }),
});

export const SyncCheckNowRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  dirtyRelativePaths: z.array(z.string()),
});

export const ResolveConflictRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  relativePath: z.string().trim().min(1),
  resolution: z.enum(['reload_disk', 'keep_local']),
  localData: z.unknown().optional(),
});

export const OpenExternalAppRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  relativeTarget: z.string(),
  appId: z.string().trim().min(1).optional(),
});

export const RevealPathRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  relativeTarget: z.string(),
});

export const ExportPackageRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  locale: LocaleTagSchema,
  format: z.enum(['json_package', 'csv', 'xliff']),
  outputDir: z.string().trim().min(1),
  category: TextCategorySchema.optional(),
  origin: TextOriginSchema.optional(),
  status: TranslationStatusSchema.optional(),
});

export const PreviewImportRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  locale: LocaleTagSchema,
  filePath: z.string().trim().min(1),
  format: z.enum(['json', 'csv', 'xliff']).optional(),
});

export const ApplyImportRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  locale: LocaleTagSchema,
  filePath: z.string().trim().min(1),
  format: z.enum(['json', 'csv', 'xliff']).optional(),
  overwriteConflicts: z.boolean(),
  selectedEntryIds: z.array(z.string().trim().min(1)).optional(),
});

export const RunValidationRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  locale: LocaleTagSchema,
  category: TextCategorySchema.optional(),
});

export const RunBuildRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  locale: LocaleTagSchema,
  patchFormats: z.array(PatchFormatSchema).min(1).optional(),
  patchTargetMode: PatchTargetModeSchema.optional(),
});

export const ReadBuildLogRequestSchema = z.object({
  projectDir: z.string().trim().min(1),
  buildId: z.string().trim().min(1),
});

export function toIpcError(error: unknown): IpcErrorPayload {
  if (error instanceof z.ZodError) {
    return {
      code: 'VALIDATION_ERROR',
      message: error.issues
        .map(
          (issue) => `${issue.path.join('.') || '<input>'}: ${issue.message}`,
        )
        .join('; '),
    };
  }
  if (error instanceof PathSecurityError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof StorageError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof ProjectServiceError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof PatchError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof ExtractionError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof TranslationServiceError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof ExternalToolError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof InterchangeError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof InsertionError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof BuildError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof Error) {
    return { code: 'UNEXPECTED_ERROR', message: error.message };
  }
  return {
    code: 'UNEXPECTED_ERROR',
    message: 'An unexpected error occurred.',
  };
}

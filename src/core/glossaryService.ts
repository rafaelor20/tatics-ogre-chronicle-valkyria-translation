import path from 'node:path';
import {
  CURRENT_SCHEMA_VERSION,
  GlossaryFileSchema,
  GlossaryTermSchema,
  type GlossaryFile,
  type GlossaryTerm,
} from './schemas';
import {
  readJsonFile,
  resolveSafeProjectPath,
  writeJsonAtomic,
} from './storage';

const GLOSSARY_REL_PATH = 'metadata/glossary.json';

export interface GlossaryQuery {
  readonly search?: string;
  readonly category?: string;
}

async function readGlossaryOrEmpty(projectDir: string): Promise<GlossaryFile> {
  const absPath = resolveSafeProjectPath(
    path.resolve(projectDir),
    GLOSSARY_REL_PATH,
  );
  try {
    return await readJsonFile(absPath, GlossaryFileSchema);
  } catch {
    return { schemaVersion: CURRENT_SCHEMA_VERSION, terms: [] };
  }
}

export async function listGlossaryTerms(
  projectDir: string,
  query?: GlossaryQuery,
): Promise<GlossaryTerm[]> {
  const glossary = await readGlossaryOrEmpty(projectDir);
  const needle = query?.search?.trim().toLowerCase() ?? '';
  const categoryFilter = query?.category?.trim().toLowerCase() ?? '';

  return glossary.terms.filter((term) => {
    if (
      categoryFilter.length > 0 &&
      (term.category?.toLowerCase() ?? '') !== categoryFilter
    ) {
      return false;
    }
    if (needle.length === 0) {
      return true;
    }
    const allTranslations = Object.values(term.translations).flat();
    return [
      term.id,
      term.sourceTerm,
      term.category ?? '',
      term.notes ?? '',
      ...allTranslations,
    ].some((text) => text.toLowerCase().includes(needle));
  });
}

export async function upsertGlossaryTerm(
  projectDir: string,
  input: GlossaryTerm,
): Promise<GlossaryTerm> {
  const resolvedRoot = path.resolve(projectDir);
  const validated = GlossaryTermSchema.parse({
    ...input,
    category:
      input.category && input.category.trim().length > 0
        ? input.category.trim()
        : undefined,
    notes:
      input.notes && input.notes.trim().length > 0
        ? input.notes.trim()
        : undefined,
  });

  const current = await readGlossaryOrEmpty(resolvedRoot);
  const byId = new Map(current.terms.map((t) => [t.id, t]));
  byId.set(validated.id, validated);

  const sortedTerms = Array.from(byId.values()).sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  const updatedFile = GlossaryFileSchema.parse({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    terms: sortedTerms,
  });

  await writeJsonAtomic(
    resolveSafeProjectPath(resolvedRoot, GLOSSARY_REL_PATH),
    updatedFile,
  );
  return validated;
}

export async function deleteGlossaryTerm(
  projectDir: string,
  termId: string,
): Promise<boolean> {
  const resolvedRoot = path.resolve(projectDir);
  const current = await readGlossaryOrEmpty(resolvedRoot);
  const remaining = current.terms.filter((t) => t.id !== termId);

  if (remaining.length === current.terms.length) {
    return false;
  }

  const updatedFile = GlossaryFileSchema.parse({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    terms: remaining,
  });

  await writeJsonAtomic(
    resolveSafeProjectPath(resolvedRoot, GLOSSARY_REL_PATH),
    updatedFile,
  );
  return true;
}

export function findMatchingGlossaryTerms(
  sourceText: string,
  terms: readonly GlossaryTerm[],
): GlossaryTerm[] {
  if (!sourceText) return [];
  return terms
    .filter((term) => sourceText.includes(term.sourceTerm))
    .sort((a, b) => {
      if (b.sourceTerm.length !== a.sourceTerm.length) {
        return b.sourceTerm.length - a.sourceTerm.length;
      }
      return a.id.localeCompare(b.id);
    });
}

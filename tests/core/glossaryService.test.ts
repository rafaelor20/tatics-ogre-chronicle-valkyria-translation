import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  deleteGlossaryTerm,
  findMatchingGlossaryTerms,
  listGlossaryTerms,
  upsertGlossaryTerm,
} from '../../src/core/glossaryService';
import { createProject } from '../../src/core/projectService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'to-cv2-glossary-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('glossaryService', () => {
  it('creates, updates, searches, and deletes glossary terms atomically in metadata/glossary.json', async () => {
    const root = await makeTempDir();
    await createProject({ projectDir: root, name: 'Glossary Test' });

    const term1 = await upsertGlossaryTerm(root, {
      id: 'term.denim',
      sourceTerm: 'デニム',
      category: 'character',
      translations: { en: ['Denam', 'Denim'] },
      notes: 'Protagonist',
      doNotTranslate: false,
    });
    expect(term1.id).toBe('term.denim');

    await upsertGlossaryTerm(root, {
      id: 'term.paladin',
      sourceTerm: 'パラディン',
      category: 'class',
      translations: { en: ['Paladin'], 'pt-BR': ['Paladino'] },
      doNotTranslate: false,
    });

    const all = await listGlossaryTerms(root);
    expect(all.map((t) => t.id)).toEqual(['term.denim', 'term.paladin']);

    const filtered = await listGlossaryTerms(root, { search: 'palad' });
    expect(filtered.map((t) => t.id)).toEqual(['term.paladin']);

    // Update existing term
    await upsertGlossaryTerm(root, {
      id: 'term.denim',
      sourceTerm: 'デニム',
      category: 'character',
      translations: { en: ['Denam'] },
      notes: 'PSP/Reborn canonical spelling',
      doNotTranslate: false,
    });
    const updated = await listGlossaryTerms(root, { search: 'Reborn' });
    expect(updated).toHaveLength(1);
    expect(updated[0]?.translations.en).toEqual(['Denam']);

    // Delete term
    const removed = await deleteGlossaryTerm(root, 'term.paladin');
    expect(removed).toBe(true);
    expect((await listGlossaryTerms(root)).map((t) => t.id)).toEqual([
      'term.denim',
    ]);
  });

  it('finds matching glossary terms inside Japanese source text', () => {
    const terms = [
      {
        id: 'term.denim',
        sourceTerm: 'デニム',
        translations: { en: ['Denam'] },
        doNotTranslate: false,
      },
      {
        id: 'term.knight',
        sourceTerm: 'ナイト',
        translations: { en: ['Knight'] },
        doNotTranslate: false,
      },
      {
        id: 'term.black_knight',
        sourceTerm: 'ブラックナイト',
        translations: { en: ['Black Knight'] },
        doNotTranslate: false,
      },
    ];

    const matches = findMatchingGlossaryTerms('ブラックナイトの証', terms);
    // Longest / most specific match first
    expect(matches.map((t) => t.id)).toEqual([
      'term.black_knight',
      'term.knight',
    ]);
  });
});

import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EXPECTED_CV2_ROM_TITLE,
  inspectSnesRom,
  recalculateSnesLoRomChecksum,
  verifyBaseRomFile,
} from '../src/adapters/romInspector';
import { ToCv2ExtractionAdapter } from '../src/adapters/extractionAdapter';
import { ToCv2InsertionAdapter } from '../src/adapters/insertionAdapter';
import {
  applyBpsPatch,
  applyIpsPatch,
  createBpsPatch,
  verifyModPatchFile,
} from '../src/adapters/patchAdapter';

const REAL_BASE_ROM = path.resolve(
  'translation-project/source/original-rom/Tactics Ogre - Let Us Cling Together (J) (V1.2).sfc',
);
const REAL_ENG_ROM = path.resolve(
  'translation-project/source/original-rom/Tactics Ogre - Let Us Cling Together (Eng. Patched).sfc',
);
const REAL_CV2_IPS = path.resolve(
  'translation-project/source/mod/TO_CV2_v166_repacked/TO_CV2_v166.ips',
);

const hasRealLocalArtifacts =
  fsSync.existsSync(REAL_BASE_ROM) && fsSync.existsSync(REAL_CV2_IPS);

describe.skipIf(!hasRealLocalArtifacts)(
  'local real-ROM & CV2 1.66 smoke verification',
  () => {
    it('verifies real base ROM, rejects English pre-patched ROM, applies TO_CV2_v166.ips, and round-trips BPS', async () => {
      const baseRes = await verifyBaseRomFile(REAL_BASE_ROM);
      expect(baseRes.verified).toBe(true);
      expect(baseRes.inspection.header.checksumValid).toBe(true);
      expect(baseRes.inspection.header.checksum).toBe(0x4c4f);

      if (fsSync.existsSync(REAL_ENG_ROM)) {
        const engRes = await verifyBaseRomFile(REAL_ENG_ROM);
        expect(engRes.verified).toBe(false);
        expect(
          engRes.issues.some((i) => i.code === 'UNEXPECTED_ROM_SIZE'),
        ).toBe(true);
      }

      const modRes = await verifyModPatchFile(REAL_CV2_IPS);
      expect(modRes.verified).toBe(true);
      expect(modRes.inspection?.recordCount).toBe(13747);
      expect(modRes.inspection?.maxEndOffset).toBe(4 * 1024 * 1024);

      const baseBytes = await fs.readFile(REAL_BASE_ROM);
      const ipsBytes = await fs.readFile(REAL_CV2_IPS);
      const cv2Rom = applyIpsPatch(baseBytes, ipsBytes);

      const cv2Inspected = inspectSnesRom(cv2Rom);
      expect(cv2Inspected.sizeBytes).toBe(4 * 1024 * 1024);
      expect(cv2Inspected.header.title).toBe(EXPECTED_CV2_ROM_TITLE);
      expect(cv2Inspected.header.checksumValid).toBe(true);
      expect(cv2Inspected.header.checksum).toBe(0x66f8);

      // BPS patch round-trip from clean v1.2 ROM -> CV2 1.66 ROM
      const bps = createBpsPatch(baseBytes, cv2Rom, 'TO_CV2_v166');
      const rebuilt = applyBpsPatch(baseBytes, bps);
      expect(rebuilt).toEqual(cv2Rom);

      // Extract real bank $06 + CV2 extended text tables
      const extractor = new ToCv2ExtractionAdapter();
      const extracted = extractor.extract({
        baseRomBytes: baseBytes,
        cv2RomBytes: cv2Rom,
      });
      expect(extracted.entries.length).toBeGreaterThan(2500);
      const byId = new Map(extracted.entries.map((e) => [e.id, e]));
      expect(byId.get('items.bank06.0001')?.sourceText).toBe('ショートソード');
      expect(byId.get('items.bank06.0007')?.origin).toBe('mod_modified');
      expect(byId.get('items.bank06.0007')?.sourceText).toBe('バルダークロー');
      expect(byId.get('characters.bank06.0990')?.sourceText).toBe('デニム');
      expect(byId.get('classes.bank06.1204')?.sourceText).toBe('ソルジャー');
      expect(byId.get('classes.cv2.00cf')?.sourceText).toBe('パラディン');
      expect(byId.get('classes.cv2.00cf')?.origin).toBe('mod_cv2');
      expect(byId.get('items.cv2.00d9')?.sourceText).toBe('『名誉』のカード');
      expect(byId.get('skills_sp.cv2.0096')?.sourceText).toBe('属性変化');
      // Compressed Mode 4 menus, prompts & CV2 extended help
      expect(byId.get('menus.a3.0000')?.sourceText).toBe(
        '[10]　はい\n[11]　いいえ[12][15]',
      );
      expect(byId.get('menus.a3.0044')?.sourceText).toBe(
        '[10]　プレイする前に\n[10]　ゲームをはじめる[12][15]',
      );
      expect(byId.get('messages.a3.0138')?.sourceText).toContain(
        '名前を入力してください。',
      );
      expect(byId.get('help_text.cv2_class.0000')?.origin).toBe('mod_cv2');
      expect(byId.get('help_text.cv2_class.0000')?.sourceText).toContain(
        'パラディンは騎士道を極めた者のみが得られる',
      );
      // Newly unlocked $A3:8000 [981..5621] story prologue, oracle, and Chapter 1 dialogue
      expect(extracted.entries.length).toBeGreaterThan(8000);
      expect(byId.get('events.a3.0981')?.sourceText).toBe(
        'オベロ海に浮かぶヴァレリア島…。',
      );
      expect(byId.get('dialogue.a3.1208')?.sourceText).toContain(
        'フィラーハの娘。',
      );
      expect(byId.get('dialogue.a3.1214')?.sourceText).toBe(
        '『…汝の誕生日を我等に示せ。',
      );
      expect(byId.get('dialogue.a3.2291')?.constraints?.maxBytes).toBe(480);
      // CV2 extended movement-type names ($E2:F390, stride 16)
      expect(byId.get('menus.cv2_move.0001')?.origin).toBe('mod_cv2');
      expect(byId.get('menus.cv2_move.0001')?.sourceText).toBe('軽歩');
      expect(byId.get('menus.cv2_move.0001')?.constraints?.maxBytes).toBe(15);

      // Insert real translations into real CV2 ROM (Bank $06, CV2 fixed-stride, AND Mode 4 compressed!), recalculate LoROM checksum, verify BPS patch & re-extraction
      const inserter = new ToCv2InsertionAdapter();
      const inserted = inserter.insert({
        cv2RomBytes: cv2Rom,
        entries: [
          {
            source: byId.get('classes.bank06.1204')!,
            translatedText: 'Soldier',
          },
          { source: byId.get('classes.cv2.00cf')!, translatedText: 'Paladin' },
          {
            source: byId.get('menus.cv2_move.0001')!,
            translatedText: 'Light',
          },
          {
            source: byId.get('menus.a3.0044')!,
            translatedText: '[10] Before Playing\n[10] Start Game[12][15]',
          },
          {
            source: byId.get('help_text.cv2_class.0000')!,
            translatedText: 'Paladin: Holy Knight of Valeria.',
          },
        ],
      });
      expect(inserted.staticLatinFontInstalled).toBe(true);
      expect(inserted.compactLatinHookInstalled).toBe(false);
      const compiled = recalculateSnesLoRomChecksum(inserted.romBytes);
      const compiledInfo = inspectSnesRom(compiled);
      expect(compiledInfo.header.checksumValid).toBe(true);

      const transOnlyBps = createBpsPatch(cv2Rom, compiled, 'en-smoke');
      expect(applyBpsPatch(cv2Rom, transOnlyBps)).toEqual(compiled);

      const reextracted = extractor.extract({
        baseRomBytes: baseBytes,
        cv2RomBytes: compiled,
      });
      const reById = new Map(reextracted.entries.map((e) => [e.id, e]));
      expect(reById.get('classes.bank06.1204')?.sourceText).toBe(
        'Ｓｏｌｄｉｅｒ',
      );
      expect(reById.get('classes.cv2.00cf')?.sourceText).toBe('Ｐａｌａｄｉｎ');
      expect(reById.get('menus.cv2_move.0001')?.sourceText).toBe('Ｌｉｇｈｔ');
      expect(reById.get('menus.a3.0044')?.sourceText).toBe(
        '[10]　Ｂｅｆｏｒｅ　Ｐｌａｙｉｎｇ\n[10]　Ｓｔａｒｔ　Ｇａｍｅ[12][15]',
      );
      expect(reById.get('help_text.cv2_class.0000')?.sourceText).toBe(
        'Ｐａｌａｄｉｎ：　Ｈｏｌｙ　Ｋｎｉｇｈｔ　ｏｆ　Ｖａｌｅｒｉａ．',
      );
    });
  },
);

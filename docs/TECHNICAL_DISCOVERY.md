# Milestone 0 — Technical Discovery Notes

This document records verified facts obtained directly from the local environment and the Tactics Ogre (SNES v1.2) + Chronicle Valkyria 1.66 (`TO_CV2_v166`) artifacts in `source/`, alongside remaining open engineering items to resolve during Milestones 3 and 8.

## 1. Environment & Toolchain (Verified)

- **OS:** Linux x86_64 (`6.18.68-2-lts`)
- **Node.js:** `v26.15.1`
- **npm:** `12.2.3`
- **Python:** `3.14.10` (auxiliary scripting only; not required at runtime by the desktop workbench)
- **Other toolchains:** `cargo`/`rustc`, `dotnet`, `go`, and `flips` are not preinstalled.
- **Stack confirmation:** Electron + TypeScript + React (Vite) via official Electron Forge CLI is confirmed as the primary desktop stack, keeping core domain logic, ROM inspection, and IPS/BPS patching in pure TypeScript with zero external native tool dependencies required at runtime.

## 2. Verified ROM & Patch Facts

### 2.1 Base Source ROM

- File: `source/original-rom/Tactics Ogre - Let Us Cling Together (J) (V1.2).sfc`
- Size: **3,145,728 bytes (3.00 MiB)** — unheadered (no 512-byte SMC copier header)
- Mapping: **SNES LoROM FastROM** (`mapMode = 0x30`), internal header at PC offset `0x7FC0`
- Header fields: Title `'Tactics Ogre         '`, ROM type `0x02`, ROM size byte `0x0C`, SRAM size byte `0x03`, country `0x00` (Japan), version `0x02` (v1.2), checksum `0x4C4F`, complement `0xB3B0` (valid)
- SHA-256: `e5f123142d3239da71be8cee1891f92b8074dea8324186562c5ff3144fa76cd3`

### 2.2 Chronicle Valkyria 1.66 (`TO_CV2_v166.ips`)

- File: `source/mod/TO_CV2_v166_repacked/TO_CV2_v166.ips`
- Size: **1,500,666 bytes**, **13,747 IPS records**
- SHA-256: `8b44f3dc3597626074f389477721aa0fc6cab3103e48f4ac19c94b0c9c5c0c0d`
- Target alignment: **Unheadered LoROM** (patches header bytes inside `0x7FC1–0x7FE0`, zero writes in headered `0x81C0–0x81FF`)
- Patched ROM result (verified in-memory):
  - Size: **4,194,304 bytes (4.00 MiB)**
  - Internal header title: `'To_Chronicle_Valeria '` (verified against `TOCV2_Tool.ini` `@@ROM Check`)
  - ROM size byte: `0x0D`, SRAM size byte: `0x05` (expanded SRAM)
  - Checksum: `0x66F8`, complement: `0x9907` — matches exact 16-bit byte sum of the 4 MiB ROM (`sum(rom) & 0xFFFF == 0x66F8`)

### 2.3 Verified CV2 Extended Text & Event Structures

Inspected directly from `TOCV2_Tool.ini`, `02_ROM&RAMアドレス.txt`, `書き込み書式.txt`, and the in-memory patched ROM:

- **Character encoding tables (`TOCV2_Tool.ini`):**
  - Single-byte table `@@0x00`: Hiragana, Katakana, full-width digits `０–９` (`0xC5–0xCE`), basic punctuation, full-width space (`0x20`), and select kanji (`0xD1–0xD9`).
  - Prefix tables `@@0x01`–`@@0x0A`: Two-byte sequences (`<prefix> <byte>`), where:
    - `0x01 0x00–0x1D`: Full-width punctuation and symbols
    - `0x01 0x27–0x40`: Full-width uppercase Latin `Ａ–Ｚ`
    - `0x01 0x41–0x5A`: Full-width lowercase Latin `ａ–ｚ`
    - `0x01 0x80+`, `0x02–0x07`, `0x09–0x0A`: Kanji tables
    - `0x08 <xx>`: Custom external characters (48 added by CV2 in `追加文字CV.txt`, stored compressed at `$348000–$3498BF`, up to 256 slots)
  - Verified inline control codes documented in `TOCV2_Tool.ini`:
    - `18 0D`: Protagonist name placeholder
    - `18 0E`: Knight Order name placeholder
    - `01 0E`: Sweat drop icon
    - `01 13`: Heart icon
    - `01 1E`: Flag icon
- **Verified CV2 fixed-stride name tables:**
  - Extended Class Names (`$306240–$30656F`, IDs `0xCF–0xFE`): **17-byte (`0x11`) fixed-stride** null-terminated records (e.g., `$306240`: `A1 B9 97 73 C0 00...` = `パラディン` / Paladin).
  - Extended Item Names (`$306590–$3067FF`, IDs `0xD9–0xFF`): **16-byte (`0x10`) fixed-stride** null-terminated records.
  - Extended Magic/SP Names (`$30A220–$30A918`, IDs `0x96–0xF8`): **17-byte (`0x11`) fixed-stride** null-terminated records.
- **Verified CV2 24-bit LoROM pointer tables:**
  - Extended Class Help pointers (`$300C20–$300D0F`, IDs `0x62–0xB1`): 3-byte little-endian SNES LoROM pointers (e.g., `00 E5 F3` -> `$F3:E500` -> PC `$39E500`).
  - Extended Item Help pointers (`$31A0A3–$31A117`, IDs `0xD9–0xFF`): 3-byte little-endian SNES LoROM pointers.
  - Extended CC Help pointers (`$39E200–$39E4FF`, IDs `0x1D–0xFF`): 3-byte little-endian SNES LoROM pointers (some IDs also host CV2-added event dialogue).
  - Event Table (`$3F0000–$3F7FFF`): Event header at `$3F0000` (`23 23 ...`), 945 event entries (`0..937` original + `938..944` added by CV2) with 3-byte pointer list at `$3F0010–$3F0B6D` and additional event data at `$3F0B70–$3F7FFF`.
- **Verified contiguous free space (`>= 4 KiB` zero-filled blocks in 4 MiB CV2 ROM):**
  - Over **350 KiB** of contiguous `0x00` blocks verified inside `$300000–$3FFFFF` (largest: `$34A400–$368001` = 121.8 KiB, `$32AA0E–$33FFFF` = 87.5 KiB, `$3E6B3F–$3EFFFF` = 38.0 KiB, `$3F0D5D–$3F7FFF` = 29.3 KiB, `$31C052–$31FDFF` = 15.8 KiB, `$39A4B0–$39E000` = 15.1 KiB, `$3A152F–$3A3FFF` = 10.9 KiB).

## 3. Architectural Implications & Remaining Research Items

1. **Latin / English Length Constraint (Critical Finding):**
   Because native full-width Latin letters use 2-byte `0x01 xx` codes, a 17-byte fixed-stride name slot (16 payload bytes + `0x00`) fits at most **8 full-width characters**, and a 16-byte item slot fits **7 full-width characters**. Full English/multi-language localization in Milestone 3/8 will need either:
   - Single-byte Latin/VWF font support mapped into unused single-byte table ranges or a dedicated VWF routine (utilizing verified free space in `$31C052–$31FDFF` / `$34A400+`), and/or
   - Strict byte-budget enforcement per `LocaleProfile` until a VWF/half-width text engine patch is verified.
2. **Vanilla Text & Compression Research (Scheduled for Milestone 3):**
   Exact vanilla Tactics Ogre (J) v1.2 text table addresses (vanilla class/item/SP names, menu strings, battle messages, dialogue/event compression algorithm, and help-text decompression routine at `$39E500+`) must be verified via binary inspection before coding the full `ExtractionAdapter` and `InsertionAdapter`.
3. **Patch Output Strategy (Default Design):**
   - Implement both **BPS** (primary: CRC32-verified source/target/patch integrity, handles relocations and >4 MiB ROMs cleanly) and **IPS** (optional legacy output when target <= 16 MiB) in pure TypeScript with zero external binary dependencies.
   - Support selecting the distributable patch target base in Build configuration:
     - **Translation-only patch** (targets the `TO_CV2_v166`-patched ROM — avoids redistributing CV2's patch bytes), or
     - **Combined patch** (targets clean `Tactics Ogre (J) (V1.2).sfc` — single-step user patch applying both CV2 1.66 and translation).
4. **Proposed Repository Structure:**
   Scaffold the Electron Forge Vite + TypeScript app cleanly at the repository root (merging generated config files without touching `docs/`, `source/`, `builds/`, `GEMINI.md`, `PROJECT_BRIEF.md`, or `BOOTSTRAP_PROMPT.md`) with clear module boundaries:
   - `src/core/` — Pure TypeScript domain schemas (Zod), JSON/CSV/XLIFF serializers, validation engine, sync/conflict resolver, export package builder, build manifest generator (100% Electron-free, unit-tested via Vitest)
   - `src/adapters/` — Isolated ROM inspector, IPS/BPS patch engine, extraction adapter, insertion adapter, safe external tool runner (100% Electron-free, unit-tested via Vitest)
   - `src/main/` — Electron main process, atomic filesystem repository, `chokidar` watcher, typed IPC handlers, native dialogs, structured logger
   - `src/preload/` — Minimal secure `contextBridge` API (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`)
   - `src/renderer/` — React + Vite desktop UI components and workflow views
   - `tests/` — Vitest unit, adapter, filesystem-sync, and React component tests (synthetic fixtures only; zero copyrighted ROMs)

## 4. Verified Mode 4 LZSS Compression, `$A3:8000`, and Safe `< 0xF0` Compact Latin Hook

Verified directly against 65816 machine code in `Tactics Ogre (J) (V1.2).sfc` and `TO_CV2_v166.ips`:

- **Mode 4 Static-Dictionary LZSS Decompressor (`$81:F79F` -> `$81:F860`):**
  - Static dictionary lives at **`$A1:D400` (`PC 0x10D400`)**: byte 0 = `0x04` (mode 4), byte 1 = `0x03` (`lenBits = 3`), followed by 8,192 bytes of fixed dictionary data at `$A1:D402` (`PC 0x10D402`).
  - Compressed stream header: 16-bit LE `uncompressedLength`, followed by MSB-first flag bytes:
    - **Bit `1`**: literal byte copied directly from stream.
    - **Bit `0`**: 2-byte static dictionary reference `(b0, b1)` -> `length = (b0 >> 5) + 3` (`3..10` bytes), `dictOffset = ((b0 & 0x1F) << 8) | b1` (`0..8191` into `$A1:D402`).
  - **32 KiB SNES LoROM bank boundary constraint:** `$81:F860` advances source pointer with 16-bit `INX` inside a single data bank (`DBR`), so relocated compressed streams written into `$34A400–$368000` / `$32AA0E–$340000` MUST NEVER cross a 32 KiB bank boundary (`$xx:FFFF -> $(xx+1):8000`).
- **Master Compressed Text Table (`$A3:8000`, `PC 0x118000`):**
  - 3-byte little-endian FastROM LoROM pointers `(lo, hi, bank)`.
  - Indices `0..194`: System menus (including `[0044]` `"Before Playing / Start Game"` 2nd menu), confirmations (`[0000]` Yes/No, battle confirmations), Name Entry (`[0138]..[0140]`), Birthday (`[0153]`), Knight Order (`[0154]`), Save/Load/Copy/Erase/TurboFile (`[0131]..[0184]`), Music Mode (`[0172]`), and opening/ending narration (`[0033]..[0038]`, `[0048]..[0065]`).
  - Indices `195..921`: Vanilla/CV2-modified item, spell, skill, class, menu, config, and battle command help descriptions.
  - Indices `922..980`: Shopkeeper and Deneb shop dialogue.
  - Indices `981..5621`: Story prologue, tutorial dialogue, Warren Report, and main story cutscenes (deferred).
- **CV2 Extended Compressed Help Tables (same Mode 4 decompressor & `$A1:D400` dictionary):**
  - `$300C20`: 47 extended class help descriptions (`0..46`).
  - `$31A0A3`: 36 extended item help descriptions (`0..38`, skipping `00:0000`).
  - `$39E200`: 99 extended class-change (CC) help descriptions (`0..100`, skipping `00:0000`).
- **65816 Script Text Interpreter Control Codes (`$81:BCD5`, `$81:F63E`, jump table `$81:F666`):**
  - `0x00`: string terminator.
  - `0x01..0x0F`: 2-byte character/kanji/icon prefix.
  - `0x16`: 1-byte newline (`\n`).
  - `0x10, 0x11, 0x12, 0x13, 0x15, 0x19`: 1-byte UI/choice/wait control codes.
  - `0x14, 0x18, 0x1A, 0x1B, 0x1C, 0x1D, 0x1E, 0x1F`: 2-byte control codes (e.g., `18 0D` = protagonist, `18 0E` = knight order, `14 xx` = text speed).
  - `0xF0..0xFF`: 2-byte recursive Bank `$06` word reference (`index = ((b0 - 0xF0) << 8) | b1`) looked up via `$8C:C0C7`.
- **Safe `< 0xF0` Single-Byte Compact Latin Hook (`$81:C8BC` -> `$E3:C100`):**
  - Because `$81:BCD5` and `$81:F654` recursively treat bytes `>= 0xF0` as Bank `$06` word pointers, the single-byte Latin hook is strictly constrained to the 20 verified unused bytes **`0xDC..0xEF`** (`e, a, r, o, i, n, t, l, s, h, d, u, c, m, g, y, S, B, C, p`), verified unused across both Bank `$06` and all 5,622 valid `$A3:8000` compressed entries. This leaves 683 bytes free in Bank `$06`, fits all 149 CV2 fixed-stride slots with 0 overflows, and prevents recursive `CMP #$F0` corruption inside compressed menus and help text.

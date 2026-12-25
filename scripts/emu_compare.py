#!/usr/bin/env python3
"""
Side-by-side A/B visual comparison runner for Tactics Ogre + Chronicle Valeria 2 v1.66.

Patches the clean base ROM with TO_CV2_v166.ips (untranslated baseline), runs the
exact same deterministic headless Snes9x scenario against both the untranslated CV2 ROM
and the latest compiled translated ROM, and writes side-by-side PNG diffs + JSON report.
"""

from __future__ import annotations

import argparse
import json
import pathlib
import struct
import sys
import zlib
from typing import Any

from emu_runner import (
    default_tactics_ogre_scenario,
    encode_rgb24_png,
    find_latest_compiled_rom,
    run_scenario,
)


def apply_ips(base_bytes: bytes, ips_bytes: bytes) -> bytes:
    out = bytearray(base_bytes)
    pos = 5
    while pos < len(ips_bytes):
        if ips_bytes[pos : pos + 3] == b"EOF":
            break
        offset = int.from_bytes(ips_bytes[pos : pos + 3], "big")
        size = int.from_bytes(ips_bytes[pos + 3 : pos + 5], "big")
        pos += 5
        if size == 0:
            rle_len = int.from_bytes(ips_bytes[pos : pos + 2], "big")
            val = ips_bytes[pos + 2]
            pos += 3
            if offset + rle_len > len(out):
                out.extend(b"\x00" * (offset + rle_len - len(out)))
            out[offset : offset + rle_len] = bytes([val]) * rle_len
        else:
            data = ips_bytes[pos : pos + size]
            pos += size
            if offset + size > len(out):
                out.extend(b"\x00" * (offset + size - len(out)))
            out[offset : offset + size] = data
    return bytes(out)


def decode_rgb24_png(png_bytes: bytes) -> tuple[int, int, bytes]:
    pos = 8
    idat = bytearray()
    w = h = 0
    while pos < len(png_bytes):
        length = struct.unpack_from(">I", png_bytes, pos)[0]
        ctype = png_bytes[pos + 4 : pos + 8]
        cdata = png_bytes[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            w, h = struct.unpack_from(">II", cdata, 0)
        elif ctype == b"IDAT":
            idat.extend(cdata)
        elif ctype == b"IEND":
            break
    raw = zlib.decompress(bytes(idat))
    out = bytearray(w * h * 3)
    stride = w * 3
    for y in range(h):
        row = raw[y * (stride + 1) + 1 : (y + 1) * (stride + 1)]
        out[y * stride : (y + 1) * stride] = row
    return w, h, bytes(out)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Compare untranslated CV2 ROM vs translated ROM side-by-side in headless Snes9x"
    )
    parser.add_argument(
        "--core",
        type=pathlib.Path,
        default=pathlib.Path(".workbench/libretro/snes9x_libretro.so"),
    )
    parser.add_argument(
        "--base-rom",
        type=pathlib.Path,
        default=pathlib.Path(
            "translation-project/source/original-rom/Tactics Ogre - Let Us Cling Together (J) (V1.2).sfc"
        ),
    )
    parser.add_argument(
        "--mod-ips",
        type=pathlib.Path,
        default=pathlib.Path(
            "translation-project/source/mod/TO_CV2_v166_repacked/TO_CV2_v166.ips"
        ),
    )
    parser.add_argument(
        "--translated-rom",
        type=pathlib.Path,
        default=None,
        help="Path to compiled translated .sfc ROM (defaults to latest translation-project/builds/*/tactics-ogre-cv2-*.sfc)",
    )
    parser.add_argument(
        "--out-dir",
        type=pathlib.Path,
        default=pathlib.Path("translation-project/builds/compare-jp-vs-en"),
    )
    parser.add_argument("--scenario", type=pathlib.Path, default=None)
    args = parser.parse_args()

    translated_rom = args.translated_rom or find_latest_compiled_rom()
    if translated_rom is None or not translated_rom.exists():
        print("ERROR: No compiled translated ROM found in builds/.", file=sys.stderr)
        return 2
    for req_path, label in [
        (args.core, "libretro core"),
        (args.base_rom, "base ROM"),
        (args.mod_ips, "CV2 IPS patch"),
    ]:
        if not req_path.exists():
            print(f"ERROR: Missing {label}: {req_path}", file=sys.stderr)
            return 2

    args.out_dir.mkdir(parents=True, exist_ok=True)
    jp_rom_path = args.out_dir / "tactics-ogre-cv2-jp.sfc"
    jp_rom_path.write_bytes(
        apply_ips(args.base_rom.read_bytes(), args.mod_ips.read_bytes())
    )

    steps = (
        json.loads(args.scenario.read_text(encoding="utf-8"))
        if args.scenario
        else default_tactics_ogre_scenario()
    )

    jp_rep = run_scenario(args.core, jp_rom_path, args.out_dir / "jp", steps)
    en_rep = run_scenario(args.core, translated_rom, args.out_dir / "en", steps)

    sbs_dir = args.out_dir / "side_by_side"
    sbs_dir.mkdir(parents=True, exist_ok=True)

    comparisons: list[dict[str, Any]] = []
    for jp_cp, en_cp in zip(jp_rep["checkpoints"], en_rep["checkpoints"]):
        w1, h1, rgb1 = decode_rgb24_png(
            pathlib.Path(jp_cp["screenshotPath"]).read_bytes()
        )
        w2, h2, rgb2 = decode_rgb24_png(
            pathlib.Path(en_cp["screenshotPath"]).read_bytes()
        )
        if (w1, h1) != (w2, h2):
            raise RuntimeError(f"Dimension mismatch on {jp_cp['name']}")

        div = 4
        out_w = w1 * 2 + div
        sbs = bytearray(out_w * h1 * 3)
        diff_px = 0
        for y in range(h1):
            r1 = rgb1[y * w1 * 3 : (y + 1) * w1 * 3]
            r2 = rgb2[y * w2 * 3 : (y + 1) * w2 * 3]
            for x in range(w1):
                i = x * 3
                if r1[i] != r2[i] or r1[i + 1] != r2[i + 1] or r1[i + 2] != r2[i + 2]:
                    diff_px += 1
            dst = y * out_w * 3
            sbs[dst : dst + w1 * 3] = r1
            sbs[dst + w1 * 3 : dst + (w1 + div) * 3] = b"\x55\x55\x55" * div
            sbs[dst + (w1 + div) * 3 : dst + out_w * 3] = r2

        sbs_path = sbs_dir / f"{jp_cp['name']}_jp_vs_en.png"
        sbs_path.write_bytes(encode_rgb24_png(bytes(sbs), out_w, h1))
        comparisons.append(
            {
                "checkpoint": jp_cp["name"],
                "frame": jp_cp["frame"],
                "identicalFrame": jp_cp["frameSha256"] == en_cp["frameSha256"],
                "changedPixels": diff_px,
                "changedPercent": round(diff_px * 100.0 / (w1 * h1), 2),
                "jpNonBlack": jp_cp["nonBlackRatio"],
                "enNonBlack": en_cp["nonBlackRatio"],
                "sideBySidePath": str(sbs_path),
            }
        )

    report = {
        "passed": bool(jp_rep["passed"] and en_rep["passed"]),
        "jpRom": str(jp_rom_path),
        "translatedRom": str(translated_rom),
        "jpPassed": jp_rep["passed"],
        "enPassed": en_rep["passed"],
        "jpFps": jp_rep["effectiveFps"],
        "enFps": en_rep["effectiveFps"],
        "comparisons": comparisons,
    }
    (args.out_dir / "comparison_report.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8"
    )
    print(json.dumps(report, indent=2))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

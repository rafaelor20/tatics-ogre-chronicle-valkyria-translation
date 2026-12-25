#!/usr/bin/env python3
"""
Headless Libretro (Snes9x) automated test runner for Tactics Ogre + Chronicle Valeria 2 v1.66.

Uses only the Python standard library (ctypes + zlib + struct) so it runs offline with
zero external Python dependencies.
"""

from __future__ import annotations

import argparse
import ctypes
import hashlib
import json
import pathlib
import struct
import sys
import time
import zlib
from dataclasses import dataclass, field
from typing import Any

# Libretro constants
RETRO_API_VERSION = 1

RETRO_ENVIRONMENT_GET_CAN_DUPE = 3
RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY = 9
RETRO_ENVIRONMENT_SET_PIXEL_FORMAT = 10
RETRO_ENVIRONMENT_GET_VARIABLE = 15
RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE = 17
RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY = 31

RETRO_PIXEL_FORMAT_0RGB1555 = 0
RETRO_PIXEL_FORMAT_XRGB8888 = 1
RETRO_PIXEL_FORMAT_RGB565 = 2

RETRO_DEVICE_JOYPAD = 1
RETRO_MEMORY_SYSTEM_RAM = 2

BUTTON_MAP: dict[str, int] = {
    "B": 0,
    "Y": 1,
    "SELECT": 2,
    "START": 3,
    "UP": 4,
    "DOWN": 5,
    "LEFT": 6,
    "RIGHT": 7,
    "A": 8,
    "X": 9,
    "L": 10,
    "R": 11,
}


class RetroSystemInfo(ctypes.Structure):
    _fields_ = [
        ("library_name", ctypes.c_char_p),
        ("library_version", ctypes.c_char_p),
        ("valid_extensions", ctypes.c_char_p),
        ("need_fullpath", ctypes.c_bool),
        ("block_extract", ctypes.c_bool),
    ]


class RetroGameGeometry(ctypes.Structure):
    _fields_ = [
        ("base_width", ctypes.c_uint),
        ("base_height", ctypes.c_uint),
        ("max_width", ctypes.c_uint),
        ("max_height", ctypes.c_uint),
        ("aspect_ratio", ctypes.c_float),
    ]


class RetroSystemTiming(ctypes.Structure):
    _fields_ = [
        ("fps", ctypes.c_double),
        ("sample_rate", ctypes.c_double),
    ]


class RetroSystemAvInfo(ctypes.Structure):
    _fields_ = [
        ("geometry", RetroGameGeometry),
        ("timing", RetroSystemTiming),
    ]


class RetroGameInfo(ctypes.Structure):
    _fields_ = [
        ("path", ctypes.c_char_p),
        ("data", ctypes.c_void_p),
        ("size", ctypes.c_size_t),
        ("meta", ctypes.c_char_p),
    ]


class RetroVariable(ctypes.Structure):
    _fields_ = [
        ("key", ctypes.c_char_p),
        ("value", ctypes.c_char_p),
    ]


ENV_CB_TYPE = ctypes.CFUNCTYPE(ctypes.c_bool, ctypes.c_uint, ctypes.c_void_p)
VIDEO_CB_TYPE = ctypes.CFUNCTYPE(
    None, ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint, ctypes.c_size_t
)
AUDIO_SAMPLE_CB_TYPE = ctypes.CFUNCTYPE(None, ctypes.c_int16, ctypes.c_int16)
AUDIO_BATCH_CB_TYPE = ctypes.CFUNCTYPE(
    ctypes.c_size_t, ctypes.POINTER(ctypes.c_int16), ctypes.c_size_t
)
INPUT_POLL_CB_TYPE = ctypes.CFUNCTYPE(None)
INPUT_STATE_CB_TYPE = ctypes.CFUNCTYPE(
    ctypes.c_int16, ctypes.c_uint, ctypes.c_uint, ctypes.c_uint, ctypes.c_uint
)


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def encode_rgb24_png(rgb_bytes: bytes, width: int, height: int) -> bytes:
    stride = width * 3
    raw = bytearray()
    for y in range(height):
        raw.append(0)  # Filter type 0 (None)
        row_start = y * stride
        raw.extend(rgb_bytes[row_start : row_start + stride])
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", zlib.compress(bytes(raw), level=6))
        + _png_chunk(b"IEND", b"")
    )


def convert_frame_to_rgb24(
    raw: bytes, width: int, height: int, pitch: int, pixel_format: int
) -> tuple[bytes, float]:
    out = bytearray(width * height * 3)
    non_black = 0
    total_pixels = width * height
    dst = 0

    if pixel_format == RETRO_PIXEL_FORMAT_RGB565:
        for y in range(height):
            row = raw[y * pitch : y * pitch + width * 2]
            for x in range(width):
                px = row[x * 2] | (row[x * 2 + 1] << 8)
                r = ((px >> 11) & 0x1F) * 255 // 31
                g = ((px >> 5) & 0x3F) * 255 // 63
                b = (px & 0x1F) * 255 // 31
                out[dst] = r
                out[dst + 1] = g
                out[dst + 2] = b
                if r or g or b:
                    non_black += 1
                dst += 3
    elif pixel_format == RETRO_PIXEL_FORMAT_XRGB8888:
        for y in range(height):
            row = raw[y * pitch : y * pitch + width * 4]
            for x in range(width):
                b = row[x * 4]
                g = row[x * 4 + 1]
                r = row[x * 4 + 2]
                out[dst] = r
                out[dst + 1] = g
                out[dst + 2] = b
                if r or g or b:
                    non_black += 1
                dst += 3
    else:  # 0RGB1555
        for y in range(height):
            row = raw[y * pitch : y * pitch + width * 2]
            for x in range(width):
                px = row[x * 2] | (row[x * 2 + 1] << 8)
                r = ((px >> 10) & 0x1F) * 255 // 31
                g = ((px >> 5) & 0x1F) * 255 // 31
                b = (px & 0x1F) * 255 // 31
                out[dst] = r
                out[dst + 1] = g
                out[dst + 2] = b
                if r or g or b:
                    non_black += 1
                dst += 3

    ratio = non_black / total_pixels if total_pixels > 0 else 0.0
    return bytes(out), ratio


@dataclass
class FrameCapture:
    raw: bytes = b""
    width: int = 0
    height: int = 0
    pitch: int = 0
    pixel_format: int = RETRO_PIXEL_FORMAT_0RGB1555
    frame_number: int = 0


@dataclass
class HeadlessSnesRunner:
    core_path: pathlib.Path
    save_dir: pathlib.Path
    core_options: dict[str, str] = field(
        default_factory=lambda: {
            # Required by Chronicle Valeria 2 v1.66 (TO_CV2)
            "snes9x_block_invalid_vram_access": "disabled",
        }
    )

    def __post_init__(self) -> None:
        self.save_dir.mkdir(parents=True, exist_ok=True)
        self._sys_dir_bytes = str(self.save_dir).encode("utf-8")
        self._opt_value_cache: dict[str, bytes] = {
            k: v.encode("utf-8") for k, v in self.core_options.items()
        }
        self._pixel_format = RETRO_PIXEL_FORMAT_0RGB1555
        self._pressed_buttons: set[int] = set()
        self._capture_next = False
        self._last_capture = FrameCapture()
        self._frame_count = 0
        self._rom_buf: ctypes.Array[ctypes.c_char] | None = None
        self._rom_path_bytes: bytes = b""
        self._loaded = False

        resolved_core = self.core_path.resolve()
        if sys.platform == "win32":
            self._lib = ctypes.CDLL(str(resolved_core), winmode=0)
        else:
            self._lib = ctypes.CDLL(str(resolved_core))
        self._bind_symbols()
        self._register_callbacks()

        api_ver = self._lib.retro_api_version()
        if api_ver != RETRO_API_VERSION:
            raise RuntimeError(f"Unsupported libretro API version: {api_ver}")

        self._sys_info = RetroSystemInfo()
        self._lib.retro_get_system_info(ctypes.byref(self._sys_info))
        self.library_name = (self._sys_info.library_name or b"unknown").decode(
            "utf-8", errors="replace"
        )
        self.library_version = (self._sys_info.library_version or b"unknown").decode(
            "utf-8", errors="replace"
        )
        self._lib.retro_init()

    def _bind_symbols(self) -> None:
        lib = self._lib
        lib.retro_api_version.restype = ctypes.c_uint
        lib.retro_get_system_info.argtypes = [ctypes.POINTER(RetroSystemInfo)]
        lib.retro_get_system_av_info.argtypes = [ctypes.POINTER(RetroSystemAvInfo)]
        lib.retro_init.argtypes = []
        lib.retro_deinit.argtypes = []
        lib.retro_set_environment.argtypes = [ENV_CB_TYPE]
        lib.retro_set_video_refresh.argtypes = [VIDEO_CB_TYPE]
        lib.retro_set_audio_sample.argtypes = [AUDIO_SAMPLE_CB_TYPE]
        lib.retro_set_audio_sample_batch.argtypes = [AUDIO_BATCH_CB_TYPE]
        lib.retro_set_input_poll.argtypes = [INPUT_POLL_CB_TYPE]
        lib.retro_set_input_state.argtypes = [INPUT_STATE_CB_TYPE]
        lib.retro_load_game.argtypes = [ctypes.POINTER(RetroGameInfo)]
        lib.retro_load_game.restype = ctypes.c_bool
        lib.retro_unload_game.argtypes = []
        lib.retro_run.argtypes = []
        lib.retro_get_memory_data.argtypes = [ctypes.c_uint]
        lib.retro_get_memory_data.restype = ctypes.c_void_p
        lib.retro_get_memory_size.argtypes = [ctypes.c_uint]
        lib.retro_get_memory_size.restype = ctypes.c_size_t
        lib.retro_serialize_size.argtypes = []
        lib.retro_serialize_size.restype = ctypes.c_size_t
        lib.retro_serialize.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
        lib.retro_serialize.restype = ctypes.c_bool
        lib.retro_unserialize.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
        lib.retro_unserialize.restype = ctypes.c_bool

    def _register_callbacks(self) -> None:
        @ENV_CB_TYPE
        def env_cb(cmd: int, data: int) -> bool:
            if cmd == RETRO_ENVIRONMENT_SET_PIXEL_FORMAT:
                fmt = ctypes.cast(data, ctypes.POINTER(ctypes.c_int)).contents.value
                if fmt in (
                    RETRO_PIXEL_FORMAT_0RGB1555,
                    RETRO_PIXEL_FORMAT_XRGB8888,
                    RETRO_PIXEL_FORMAT_RGB565,
                ):
                    self._pixel_format = fmt
                    return True
                return False
            if cmd == RETRO_ENVIRONMENT_GET_CAN_DUPE:
                ctypes.cast(data, ctypes.POINTER(ctypes.c_bool)).contents.value = True
                return True
            if cmd in (
                RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY,
                RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY,
            ):
                ctypes.cast(
                    data, ctypes.POINTER(ctypes.c_char_p)
                ).contents.value = self._sys_dir_bytes
                return True
            if cmd == RETRO_ENVIRONMENT_GET_VARIABLE:
                var = ctypes.cast(data, ctypes.POINTER(RetroVariable)).contents
                if var.key:
                    key = var.key.decode("utf-8", errors="ignore")
                    if key in self._opt_value_cache:
                        var.value = self._opt_value_cache[key]
                        return True
                return False
            if cmd == RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE:
                ctypes.cast(data, ctypes.POINTER(ctypes.c_bool)).contents.value = False
                return True
            return False

        @VIDEO_CB_TYPE
        def video_cb(data: int, width: int, height: int, pitch: int) -> None:
            if not self._capture_next or not data or width == 0 or height == 0:
                return
            buf = ctypes.string_at(data, pitch * height)
            self._last_capture = FrameCapture(
                raw=buf,
                width=width,
                height=height,
                pitch=pitch,
                pixel_format=self._pixel_format,
                frame_number=self._frame_count,
            )

        @AUDIO_SAMPLE_CB_TYPE
        def audio_sample_cb(_left: int, _right: int) -> None:
            return None

        @AUDIO_BATCH_CB_TYPE
        def audio_batch_cb(_data: Any, frames: int) -> int:
            return frames

        @INPUT_POLL_CB_TYPE
        def input_poll_cb() -> None:
            return None

        @INPUT_STATE_CB_TYPE
        def input_state_cb(port: int, device: int, index: int, btn_id: int) -> int:
            if port == 0 and device == RETRO_DEVICE_JOYPAD and index == 0:
                return 1 if btn_id in self._pressed_buttons else 0
            return 0

        # Keep strong references on self so Python GC never collects ctypes callbacks
        self._env_cb = env_cb
        self._video_cb = video_cb
        self._audio_sample_cb = audio_sample_cb
        self._audio_batch_cb = audio_batch_cb
        self._input_poll_cb = input_poll_cb
        self._input_state_cb = input_state_cb

        self._lib.retro_set_environment(self._env_cb)
        self._lib.retro_set_video_refresh(self._video_cb)
        self._lib.retro_set_audio_sample(self._audio_sample_cb)
        self._lib.retro_set_audio_sample_batch(self._audio_batch_cb)
        self._lib.retro_set_input_poll(self._input_poll_cb)
        self._lib.retro_set_input_state(self._input_state_cb)

    def load_rom(self, rom_path: pathlib.Path) -> None:
        rom_bytes = rom_path.read_bytes()
        self._rom_buf = ctypes.create_string_buffer(rom_bytes, len(rom_bytes))
        self._rom_path_bytes = str(rom_path.resolve()).encode("utf-8")
        info = RetroGameInfo(
            path=self._rom_path_bytes,
            data=ctypes.cast(self._rom_buf, ctypes.c_void_p),
            size=len(rom_bytes),
            meta=None,
        )
        ok = self._lib.retro_load_game(ctypes.byref(info))
        if not ok:
            raise RuntimeError(f"retro_load_game failed for {rom_path}")
        self._loaded = True
        av_info = RetroSystemAvInfo()
        self._lib.retro_get_system_av_info(ctypes.byref(av_info))
        self.fps_nominal = av_info.timing.fps

    def step(self, frames: int, buttons: list[str] | None = None) -> None:
        btn_ids = {BUTTON_MAP[b.upper()] for b in (buttons or [])}
        self._pressed_buttons = btn_ids
        self._capture_next = False
        for i in range(frames):
            if i == frames - 1:
                self._capture_next = True
            self._frame_count += 1
            self._lib.retro_run()
        self._pressed_buttons = set()
        self._capture_next = False

    def tap(
        self,
        buttons: list[str],
        hold_frames: int = 4,
        wait_after: int = 20,
    ) -> None:
        self.step(hold_frames, buttons=buttons)
        if wait_after > 0:
            self.step(wait_after)

    def read_wram(self) -> bytes:
        ptr = self._lib.retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM)
        size = self._lib.retro_get_memory_size(RETRO_MEMORY_SYSTEM_RAM)
        if not ptr or size == 0:
            return b""
        return ctypes.string_at(ptr, size)

    def load_state(self, state_path: pathlib.Path) -> None:
        state_bytes = state_path.read_bytes()
        buf = ctypes.create_string_buffer(state_bytes, len(state_bytes))
        ok = self._lib.retro_unserialize(
            ctypes.cast(buf, ctypes.c_void_p), len(state_bytes)
        )
        if not ok:
            raise RuntimeError(f"retro_unserialize failed for {state_path}")

    def save_state(self, state_path: pathlib.Path) -> None:
        size = self._lib.retro_serialize_size()
        buf = ctypes.create_string_buffer(size)
        ok = self._lib.retro_serialize(ctypes.cast(buf, ctypes.c_void_p), size)
        if not ok:
            raise RuntimeError(f"retro_serialize failed for {state_path}")
        state_path.parent.mkdir(parents=True, exist_ok=True)
        state_path.write_bytes(buf.raw)

    def capture_checkpoint(
        self, name: str, out_dir: pathlib.Path
    ) -> dict[str, Any]:
        # Step 1 frame with capture active to ensure a fresh non-duped framebuffer
        self._capture_next = True
        self._frame_count += 1
        self._lib.retro_run()
        self._capture_next = False

        cap = self._last_capture
        rgb, non_black_ratio = convert_frame_to_rgb24(
            cap.raw, cap.width, cap.height, cap.pitch, cap.pixel_format
        )
        frame_sha256 = hashlib.sha256(rgb).hexdigest()
        wram = self.read_wram()
        wram_sha256 = hashlib.sha256(wram).hexdigest() if wram else ""

        png_path = out_dir / f"{name}.png"
        png_path.parent.mkdir(parents=True, exist_ok=True)
        png_path.write_bytes(encode_rgb24_png(rgb, cap.width, cap.height))

        return {
            "name": name,
            "frame": self._frame_count,
            "width": cap.width,
            "height": cap.height,
            "nonBlackRatio": round(non_black_ratio, 4),
            "frameSha256": frame_sha256,
            "wramSha256": wram_sha256,
            "screenshotPath": str(png_path),
        }

    def close(self) -> None:
        if self._loaded:
            self._lib.retro_unload_game()
            self._loaded = False
        self._lib.retro_deinit()


def default_tactics_ogre_scenario() -> list[dict[str, Any]]:
    """
    Deterministic Tactics Ogre (J) v1.2 + Chronicle Valeria 2 v1.66 smoke scenario:
    Boot -> Title Screen -> 2nd Menu ('Tutorial / New Game') -> Cursor Down ->
    Oracle Prompt -> Name Entry Menu -> Name Entry Keyboard -> Default Name Confirm -> Birthday.
    """
    return [
        # Boot past Quest/Nintendo logo & intro animation to Title Screen
        {"op": "step", "frames": 660},
        {"op": "tap", "buttons": ["START"], "hold": 6, "wait": 90},
        {"op": "checkpoint", "name": "01_title_screen", "minNonBlack": 0.15},
        # Select NEW GAME on Title Screen -> wait for rune backdrop + 2nd menu box
        {"op": "tap", "buttons": ["A"], "hold": 6, "wait": 240},
        {
            "op": "checkpoint",
            "name": "02_second_menu",
            "minNonBlack": 0.25,
            "expectChangedFrom": "01_title_screen",
        },
        # Move cursor DOWN from Tutorial to New Game
        {"op": "tap", "buttons": ["DOWN"], "hold": 6, "wait": 30},
        {
            "op": "checkpoint",
            "name": "03_second_menu_new_game",
            "minNonBlack": 0.25,
            "expectChangedFrom": "02_second_menu",
        },
        # Press A on New Game -> Philaha oracle intro prompt
        {"op": "tap", "buttons": ["A"], "hold": 6, "wait": 180},
        {
            "op": "checkpoint",
            "name": "04_oracle_prompt",
            "minNonBlack": 0.25,
            "expectChangedFrom": "03_second_menu_new_game",
        },
        # Press A -> Name Entry menu (Enter a name / Hiragana / Katakana / Letters / Kanji / Done)
        {"op": "tap", "buttons": ["A"], "hold": 6, "wait": 120},
        {
            "op": "checkpoint",
            "name": "05_name_entry_menu",
            "minNonBlack": 0.35,
            "expectChangedFrom": "04_oracle_prompt",
        },
        # Navigate DOWN 4 times to 'Done' and press A -> Name confirmation (Yes / No)
        {"op": "tap", "buttons": ["DOWN"], "hold": 4, "wait": 15},
        {"op": "tap", "buttons": ["DOWN"], "hold": 4, "wait": 15},
        {"op": "tap", "buttons": ["DOWN"], "hold": 4, "wait": 15},
        {"op": "tap", "buttons": ["DOWN"], "hold": 4, "wait": 15},
        {"op": "tap", "buttons": ["A"], "hold": 6, "wait": 90},
        {
            "op": "checkpoint",
            "name": "06_name_confirm",
            "minNonBlack": 0.35,
            "expectChangedFrom": "05_name_entry_menu",
        },
        # Confirm default name ('Yes') -> Birthday oracle prompt -> Birthday input screen
        {"op": "tap", "buttons": ["A"], "hold": 6, "wait": 120},
        {
            "op": "checkpoint",
            "name": "07_birthday_oracle",
            "minNonBlack": 0.25,
            "expectChangedFrom": "06_name_confirm",
        },
        {"op": "tap", "buttons": ["A"], "hold": 6, "wait": 120},
        {
            "op": "checkpoint",
            "name": "08_birthday_input",
            "minNonBlack": 0.25,
            "expectChangedFrom": "07_birthday_oracle",
        },
    ]


def run_scenario(
    core_path: pathlib.Path,
    rom_path: pathlib.Path,
    out_dir: pathlib.Path,
    steps: list[dict[str, Any]],
) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    save_dir = core_path.parent / "saves"
    runner = HeadlessSnesRunner(core_path=core_path, save_dir=save_dir)
    t0 = time.perf_counter()
    checkpoints: list[dict[str, Any]] = []
    by_name: dict[str, dict[str, Any]] = {}
    failures: list[str] = []

    try:
        runner.load_rom(rom_path)
        for step in steps:
            op = step["op"]
            if op == "step":
                runner.step(int(step["frames"]), buttons=step.get("buttons"))
            elif op == "tap":
                runner.tap(
                    buttons=list(step["buttons"]),
                    hold_frames=int(step.get("hold", 6)),
                    wait_after=int(step.get("wait", 30)),
                )
            elif op == "load_state":
                runner.load_state(pathlib.Path(step["path"]))
            elif op == "save_state":
                runner.save_state(pathlib.Path(step["path"]))
            elif op == "checkpoint":
                cp = runner.capture_checkpoint(step["name"], out_dir)
                checkpoints.append(cp)
                by_name[cp["name"]] = cp

                min_nb = float(step.get("minNonBlack", 0.0))
                if cp["nonBlackRatio"] < min_nb:
                    failures.append(
                        f'Checkpoint "{cp["name"]}" appears blank/black (nonBlackRatio={cp["nonBlackRatio"]} < {min_nb}).'
                    )
                prev_name = step.get("expectChangedFrom")
                if prev_name and prev_name in by_name:
                    if cp["frameSha256"] == by_name[prev_name]["frameSha256"]:
                        failures.append(
                            f'Checkpoint "{cp["name"]}" frame did not change from "{prev_name}" (possible freeze or ignored input).'
                        )
            else:
                raise ValueError(f"Unknown scenario op: {op}")
    finally:
        elapsed = time.perf_counter() - t0
        total_frames = runner._frame_count
        lib_name = runner.library_name
        lib_ver = runner.library_version
        runner.close()

    report = {
        "passed": len(failures) == 0,
        "core": {"name": lib_name, "version": lib_ver, "path": str(core_path)},
        "rom": {"path": str(rom_path), "sizeBytes": rom_path.stat().st_size},
        "totalFrames": total_frames,
        "elapsedSeconds": round(elapsed, 3),
        "effectiveFps": round(total_frames / elapsed, 1) if elapsed > 0 else 0.0,
        "checkpoints": checkpoints,
        "failures": failures,
    }
    (out_dir / "report.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8"
    )
    return report


def find_latest_compiled_rom(
    builds_dir: pathlib.Path | None = None,
) -> pathlib.Path | None:
    search_dirs = (
        [builds_dir]
        if builds_dir is not None
        else [pathlib.Path("translation-project/builds"), pathlib.Path("builds")]
    )
    candidates: list[pathlib.Path] = []
    for d in search_dirs:
        if d.exists():
            candidates.extend(
                p
                for p in d.glob("*/tactics-ogre-cv2-*.sfc")
                if p.parent.name != "compare-jp-vs-en"
            )
    candidates.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    return candidates[0] if candidates else None


def default_core_path() -> pathlib.Path:
    if sys.platform == "win32":
        filename = "snes9x_libretro.dll"
    elif sys.platform == "darwin":
        filename = "snes9x_libretro.dylib"
    else:
        filename = "snes9x_libretro.so"
    return pathlib.Path("emu-tests/libretro") / filename


def main() -> int:
    parser = argparse.ArgumentParser(description="Headless Snes9x libretro test runner")
    parser.add_argument(
        "--core",
        type=pathlib.Path,
        default=default_core_path(),
    )
    parser.add_argument(
        "--rom",
        type=pathlib.Path,
        default=None,
        help="Path to compiled .sfc ROM (defaults to latest builds/*/tactics-ogre-cv2-*.sfc)",
    )
    parser.add_argument(
        "--out-dir",
        type=pathlib.Path,
        default=None,
        help="Directory for screenshots and report.json (defaults to <rom_dir>/screenshots)",
    )
    parser.add_argument("--scenario", type=pathlib.Path, default=None)
    args = parser.parse_args()

    rom_path = args.rom or find_latest_compiled_rom()
    if rom_path is None:
        print(
            "ERROR: No compiled ROM found in builds/*/tactics-ogre-cv2-*.sfc. Compile a ROM first or pass --rom.",
            file=sys.stderr,
        )
        return 2
    out_dir = args.out_dir or (rom_path.parent / "screenshots")

    if not args.core.exists():
        print(f"ERROR: libretro core not found: {args.core}", file=sys.stderr)
        return 2
    if not rom_path.exists():
        print(f"ERROR: ROM file not found: {rom_path}", file=sys.stderr)
        return 2

    steps = (
        json.loads(args.scenario.read_text(encoding="utf-8"))
        if args.scenario
        else default_tactics_ogre_scenario()
    )
    report = run_scenario(args.core, rom_path, out_dir, steps)
    print(json.dumps(report, indent=2))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

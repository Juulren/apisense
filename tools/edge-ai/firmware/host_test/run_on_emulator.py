"""Builds net_test.cpp with the Android NDK and runs it on a running x86_64 emulator.

    python tools/edge-ai/firmware/host_test/run_on_emulator.py            # the tests
    python tools/edge-ai/firmware/host_test/run_on_emulator.py batch      # the fixture's JSON

This PC has no C++ compiler of its own; the code tested here uses nothing of Android
or Arduino. Needs ANDROID_HOME (with an ndk folder) and an emulator already open.
"""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ON_DEVICE = "/data/local/tmp/apisense_net_test"


def main() -> int:
    sdk = Path(os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT") or "")
    compilers = sorted(sdk.glob("ndk/*/toolchains/llvm/prebuilt/*/bin/x86_64-linux-android24-clang++*"))
    if not sdk.name or not compilers:
        print("falta ANDROID_HOME con una carpeta ndk", file=sys.stderr)
        return 2
    compiler = next((c for c in reversed(compilers) if c.suffix == ".cmd"), compilers[-1])
    adb = sdk / "platform-tools" / ("adb.exe" if os.name == "nt" else "adb")
    with tempfile.TemporaryDirectory() as folder:
        binary = Path(folder) / "net_test"
        subprocess.run(
            [str(compiler), "-std=c++17", "-Wall", "-Wextra", "-Werror", "-static-libstdc++",
             str(HERE / "net_test.cpp"), "-o", str(binary)],
            check=True,
        )
        subprocess.run([str(adb), "-e", "push", str(binary), ON_DEVICE], check=True, capture_output=True)
        try:
            subprocess.run([str(adb), "-e", "shell", f"chmod 755 {ON_DEVICE}"], check=True)
            return subprocess.run([str(adb), "-e", "shell", " ".join([ON_DEVICE, *sys.argv[1:]])]).returncode
        finally:
            subprocess.run([str(adb), "-e", "shell", f"rm -f {ON_DEVICE}"], check=False)


if __name__ == "__main__":
    sys.exit(main())

"""Check the Conda-owned libz, without allowing a host-library fallback."""

from ctypes import CDLL, c_char_p
from pathlib import Path
import sys

from actions.mcp import tool


@tool(read_only_hint=True, destructive_hint=False)
def native_zlib_version() -> str:
    """Return the version reported by the declared Linux native library."""
    library = CDLL(str(Path(sys.prefix) / "lib" / "libz.so.1"))
    library.zlibVersion.restype = c_char_p
    return library.zlibVersion().decode("ascii")

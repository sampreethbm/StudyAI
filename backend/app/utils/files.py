"""Upload validation and streaming-to-disk helpers."""

from __future__ import annotations

import re
import zipfile
from pathlib import Path

import anyio
from fastapi import UploadFile

from app.core.exceptions import FileTooLargeError, UnsupportedFileError
from app.schemas.document import FileType

CHUNK_BYTES = 1024 * 1024  # 1 MiB read/write window -> constant memory per upload

_EXTENSIONS = {".pdf": FileType.PDF, ".pptx": FileType.PPTX}
_MAGIC = {FileType.PDF: b"%PDF-", FileType.PPTX: b"PK\x03\x04"}  # PPTX is a ZIP container


def detect_file_type(filename: str) -> FileType:
    ext = Path(filename).suffix.lower()
    if ext == ".ppt":
        raise UnsupportedFileError("Legacy .ppt files aren't supported. Please save as .pptx.")
    if ext not in _EXTENSIONS:
        raise UnsupportedFileError(f"Unsupported file type '{ext or 'unknown'}'. Upload a .pdf or .pptx file.")
    return _EXTENSIONS[ext]


def safe_filename(filename: str) -> str:
    """Strip any path components and unsafe characters (display name only)."""
    name = Path(filename.replace("\\", "/")).name
    name = re.sub(r"[^\w.\- ()]+", "_", name).strip(" .")
    return name[:200] or "document"


async def stream_upload_to_disk(upload: UploadFile, dest: Path, file_type: FileType, max_bytes: int) -> int:
    """Copy an upload to `dest` in fixed-size chunks, enforcing size + signature.

    Starlette already spools large multipart bodies to a temp file, so neither
    step holds the whole file in RAM. Returns the number of bytes written.
    """
    dest.parent.mkdir(parents=True, exist_ok=True)
    written = 0
    try:
        async with await anyio.open_file(dest, "wb") as out:
            first = True
            while chunk := await upload.read(CHUNK_BYTES):
                if first:
                    if not chunk.startswith(_MAGIC[file_type]):
                        raise UnsupportedFileError(
                            f"File content doesn't look like a valid .{file_type.value} file."
                        )
                    first = False
                written += len(chunk)
                if written > max_bytes:
                    raise FileTooLargeError(f"File exceeds the {max_bytes // (1024 * 1024)} MB limit.")
                await out.write(chunk)
        if written == 0:
            raise UnsupportedFileError("The uploaded file is empty.")
        if file_type == FileType.PPTX:
            _assert_pptx_container(dest)
    except BaseException:
        dest.unlink(missing_ok=True)
        raise
    finally:
        await upload.close()
    return written


def _assert_pptx_container(path: Path) -> None:
    try:
        with zipfile.ZipFile(path) as zf:
            if not any(n.startswith("ppt/") for n in zf.namelist()):
                raise UnsupportedFileError("This ZIP file is not a PowerPoint presentation.")
    except zipfile.BadZipFile as exc:
        raise UnsupportedFileError("Corrupted .pptx file.") from exc

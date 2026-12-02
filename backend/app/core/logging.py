"""Minimal structured-ish logging setup."""

import logging
import sys


def configure_logging(level: str = "INFO") -> None:
    logging.basicConfig(
        level=level.upper(),
        format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
        stream=sys.stdout,
        force=True,
    )
    # Silence noisy third-party loggers.
    for noisy in ("httpx", "httpcore", "google_genai", "faiss"):
        logging.getLogger(noisy).setLevel(logging.WARNING)

"""Offline fixture based on the released Actions basic text package."""

from importlib.metadata import version
from pathlib import Path
import sys

from actions import Response, action
from actions.mcp import resource, tool
from pydantic import BaseModel


class Line(BaseModel):
    text: str


class Document(BaseModel):
    lines: list[Line]


@action
def count_words(text: str) -> Response[int]:
    """Count whitespace-separated words.

    Args:
        text: Text to count.
    """
    return Response(result=len(text.split()))


@tool(
    read_only_hint=True,
    destructive_hint=False,
    meta={"actions.catalog": {"categories": ["text"], "tags": ["nested"]}},
)
def review_document(document: Document) -> dict:
    """Count words in the supplied document and report the worker version.

    Args:
        document: Nested lines of text to count.
    """
    return {
        "words": sum(len(line.text.split()) for line in document.lines),
        "python": sys.version.split()[0],
        "core": version("actions-core"),
        "helper": version("actions-http-helper"),
    }


@tool()
def record_review(text: str) -> str:
    """Write a review to the fixture's history file.

    Args:
        text: Synthetic review text to save.
    """
    from os import environ

    Path(environ["ACTIONS_RUNTIME_DATADIR"], "history.txt").write_text(text, encoding="utf-8")
    return text


@tool(read_only_hint=True, destructive_hint=False, meta={"ui": {"resourceUri": "ui://review/panel"}})
def open_review() -> str:
    """Open the text review panel."""
    return "review"


@resource("ui://review/panel", mime_type="text/html;profile=mcp-app")
def review_panel() -> str:
    """Return the offline review panel."""
    return "<p>Text review</p>"

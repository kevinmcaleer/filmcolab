"""
Keep tokens out of the logs (#94).

Browsers can't send headers on a WebSocket, so some clients still put their
token in the URL (``/ws/...?token=...``), and uvicorn logs that URL when the
socket connects. This filter blanks the value of any ``token`` query
parameter before a record is written.
"""
import logging
import re

TOKEN_IN_URL = re.compile(r"([?&](?:token|access_token)=)[^&\s\"']+")


def redact(text: str) -> str:
    return TOKEN_IN_URL.sub(r"\1[hidden]", text)


class RedactTokens(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        message = record.getMessage()
        hidden = redact(message)
        if hidden != message:
            record.msg, record.args = hidden, ()
        return True


def install() -> None:
    """Filter uvicorn's access and error logs, where connection URLs appear."""
    for name in ("uvicorn.access", "uvicorn.error"):
        logging.getLogger(name).addFilter(RedactTokens())

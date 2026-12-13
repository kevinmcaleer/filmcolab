"""
Your own picture on a shot (issue #329): a screenshot, a photo of the bench,
a render or a sketch in place of the drawn thumbnail.

An upload is checked and made smaller here before it is kept: only real
JPEG, PNG, WebP, GIF or BMP images are taken, turned the right way up from
the camera's EXIF, cut down to 1920 pixels on the long edge and saved as a
JPEG, which Final Cut and every browser can show. The file goes to the media
storage the review cuts use (local folder or an S3 bucket), under
``pictures/<storyboard>/``; the card keeps its key and size, so the storage
per plan (issue #251) can count it.

An ``<img>`` can't send an Authorization header, so the page gets a signed
link: the key, a day it lasts until and an HMAC of both. The link is the
same all day, so the browser can cache the picture.
"""
import hashlib
import hmac
import io
import logging
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import event
from sqlalchemy.orm import Session

from app.services.media_storage import get_storage, work_dir
from config.settings import settings

logger = logging.getLogger(__name__)

MAX_UPLOAD_BYTES = 15 * 1024 * 1024
MAX_SOURCE_PIXELS = 50_000_000
LONG_EDGE = 1920
JPEG_QUALITY = 85
ACCEPTED_FORMATS = {"JPEG", "PNG", "WEBP", "GIF", "BMP", "MPO"}
KEY_PREFIX = "pictures/"
DAY = 24 * 3600


class PictureError(ValueError):
    """An upload that isn't a picture we can keep. The message is for people."""


@dataclass
class PreparedPicture:
    data: bytes
    width: int
    height: int


def prepare_picture(data: bytes) -> PreparedPicture:
    """Check an upload and turn it into a JPEG no wider or taller than LONG_EDGE."""
    if not data:
        raise PictureError("That file is empty.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise PictureError("That picture is too big. Use one under 15 MB.")
    try:
        with Image.open(io.BytesIO(data)) as probe:
            kind = probe.format
            width, height = probe.size
            if kind not in ACCEPTED_FORMATS:
                raise PictureError("Use a JPEG, PNG, WebP or GIF picture.")
            if width * height > MAX_SOURCE_PIXELS:
                raise PictureError("That picture has too many pixels. Use a smaller one.")
            probe.verify()
        with Image.open(io.BytesIO(data)) as image:
            image.seek(0)
            image = ImageOps.exif_transpose(image)
            if image.mode in ("RGBA", "LA", "P"):
                # Transparent parts become white, like a screenshot on a page
                rgba = image.convert("RGBA")
                image = Image.new("RGB", rgba.size, (255, 255, 255))
                image.paste(rgba, mask=rgba.split()[3])
            elif image.mode != "RGB":
                image = image.convert("RGB")
            image.thumbnail((LONG_EDGE, LONG_EDGE), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            image.save(out, "JPEG", quality=JPEG_QUALITY, optimize=True, progressive=True)
            return PreparedPicture(out.getvalue(), image.width, image.height)
    except PictureError:
        raise
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError) as exc:
        logger.info("Picture upload refused: %s", exc)
        raise PictureError("That file isn't a picture we can read. Use a JPEG, PNG, WebP or GIF.") from exc


def new_picture_key(storyboard_id: int, card_id: int) -> str:
    """A fresh key, so a new picture never reuses an old (cached) link."""
    return f"{KEY_PREFIX}{storyboard_id}/{card_id}-{uuid.uuid4().hex}.jpg"


def is_picture_key(key: str) -> bool:
    parts = key.split("/")
    return (key.startswith(KEY_PREFIX) and len(parts) == 3 and parts[1].isdigit()
            and parts[2].endswith(".jpg") and ".." not in key)


# ---- Signed links ----

def _signing_key() -> bytes:
    return (settings.SECRET_KEY or settings.JWT_SECRET_KEY or "filmcolab").encode()


def _signature(key: str, expires: int) -> str:
    return hmac.new(_signing_key(), f"picture:{key}:{expires}".encode(), hashlib.sha256).hexdigest()[:32]


def picture_url(key: Optional[str], now: Optional[float] = None) -> Optional[str]:
    """A link to the picture that works until the end of tomorrow (UTC)."""
    if not key:
        return None
    today = int((now if now is not None else time.time()) // DAY)
    expires = (today + 2) * DAY
    return f"/api/pictures/{key}?e={expires}&s={_signature(key, expires)}"


def picture_link_opens(key: str, expires: int, signature: str, now: Optional[float] = None) -> bool:
    if expires < (now if now is not None else time.time()):
        return False
    return hmac.compare_digest(_signature(key, expires), signature or "")


# ---- Keeping and removing ----

def store_picture(card, picture: PreparedPicture) -> None:
    """Keep the picture and put it on the card. The old one goes once the change is committed."""
    key = new_picture_key(card.storyboard_id, card.id)
    path = Path(work_dir()) / f"picture-{uuid.uuid4().hex}.jpg"
    path.write_bytes(picture.data)
    get_storage().put(key, path, "image/jpeg")
    forget_picture(card)
    card.picture_key = key
    card.picture_bytes = len(picture.data)
    card.picture_width = picture.width
    card.picture_height = picture.height


def forget_picture(card) -> None:
    """Take the picture off the card; its file is deleted when the session commits."""
    session = Session.object_session(card)
    if card.picture_key and session is not None:
        session.info.setdefault("pictures_to_delete", set()).add(card.picture_key)
    card.picture_key = None
    card.picture_bytes = None
    card.picture_width = None
    card.picture_height = None


def picture_bytes(key: str) -> Optional[bytes]:
    """The stored picture, for the Final Cut export."""
    storage = get_storage()
    path = storage.local_path(key)
    if path is not None:
        return path.read_bytes()
    client = getattr(storage, "client", None)
    if client is None:  # pragma: no cover - a backend with neither
        return None
    obj = client.get_object(Bucket=storage.bucket, Key=key)  # pragma: no cover - needs a bucket
    return obj["Body"].read()  # pragma: no cover


@event.listens_for(Session, "after_flush")
def _note_deleted_cards(session, flush_context):
    """A card deleted any way (by hand, by the script, with its project) leaves its picture to delete."""
    for obj in session.deleted:
        key = getattr(obj, "picture_key", None)
        if key and obj.__class__.__name__ == "Card":
            session.info.setdefault("pictures_to_delete", set()).add(key)


@event.listens_for(Session, "after_commit")
def _delete_pictures(session):
    keys = session.info.pop("pictures_to_delete", None)
    if not keys:
        return
    storage = get_storage()
    for key in keys:
        try:
            storage.delete(key)
        except Exception:  # pragma: no cover - a missing file or a bucket hiccup
            logger.warning("Couldn't delete picture %s", key, exc_info=True)


@event.listens_for(Session, "after_rollback")
def _keep_pictures(session):
    session.info.pop("pictures_to_delete", None)

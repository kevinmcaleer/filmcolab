"""
Import from Obsidian (issue #461). The page reads the folder the person
picks and posts its notes as text and its pictures as base64; with
`dry_run` nothing changes and the answer says what each file would become.
"""
import logging
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.dependencies import get_current_user
from app.models import User, get_db
from app.services import obsidian_import as vault

logger = logging.getLogger(__name__)

router = APIRouter(tags=["import"])


class VaultFileIn(BaseModel):
    path: str = Field(..., min_length=1, max_length=1000)
    text: Optional[str] = None   # a note
    data: Optional[str] = None   # a picture, base64


class VaultImport(BaseModel):
    what: Literal["ideas", "production"]
    files: List[VaultFileIn] = Field(..., min_length=1)
    on_existing: Literal["update", "skip"] = "update"
    dry_run: bool = False


@router.post("/import/obsidian")
async def import_from_obsidian(body: VaultImport, current_user: User = Depends(get_current_user),
                               db: Session = Depends(get_db)):
    """
    `what: ideas` makes each note an idea; `what: production` makes each video
    folder a project. Importing the same notes again updates (or skips) what
    the last import made.
    """
    try:
        files = vault.vault_files([item.model_dump() for item in body.files])
    except vault.VaultImportError as exc:
        raise HTTPException(status_code=status.HTTP_413_CONTENT_TOO_LARGE, detail=str(exc))
    if not files:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                            detail="There are no notes in what you picked.")
    if body.what == "ideas":
        if body.dry_run:
            return vault.plan_ideas(db, current_user, files, body.on_existing)
        return vault.import_ideas(db, current_user, files, body.on_existing)
    if body.dry_run:
        return vault.plan_productions(db, current_user, files, body.on_existing)
    return await vault.import_productions(db, current_user, files, body.on_existing)

"""Request and response bodies for project documents (issue #454)."""
from datetime import datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field

DocumentStatus = Literal["draft", "done"]


class DocumentCreate(BaseModel):
    kind: str = "note"
    title: Optional[str] = Field(None, max_length=200)
    markdown: str = ""


class DocumentUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    markdown: Optional[str] = None
    status: Optional[DocumentStatus] = None


class DocumentWrite(BaseModel):
    """A whole document of one kind, as a pipeline step writes it."""
    markdown: str
    title: Optional[str] = Field(None, max_length=200)
    status: Optional[DocumentStatus] = None


class DocumentSummary(BaseModel):
    id: int
    kind: str
    kind_label: str
    group: str
    title: str
    status: str
    summary: str
    words: int
    updated_by: Optional[str] = None
    updated_source: Optional[str] = None
    updated_at: datetime
    versions: int


class DocumentDetail(DocumentSummary):
    markdown: str
    # Signed links for imported pictures the markdown shows as fc-picture:<key>
    pictures: Dict[str, str] = {}


class DocumentKind(BaseModel):
    key: str
    label: str
    group: str
    number: int


class DocumentList(BaseModel):
    documents: List[DocumentSummary]
    kinds: List[DocumentKind]
    groups: dict
    can_edit: bool


class DocumentVersionSummary(BaseModel):
    id: int
    created_at: datetime
    author: Optional[str] = None
    lines: int


class DocumentVersionDetail(DocumentVersionSummary):
    markdown: str

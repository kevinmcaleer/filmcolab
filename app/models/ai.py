"""
AI on a user's own account (issues #158, #159, #625): their provider keys,
encrypted; the choices that follow them to every device; and a record of
each call made with a key.
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, LargeBinary, String, UniqueConstraint
from sqlalchemy.sql import func

from app.models.database import Base


class AiProviderKey(Base):
    """One provider key of one user. Only ciphertext is stored; `last4` tells keys apart."""
    __tablename__ = "ai_provider_keys"
    __table_args__ = (UniqueConstraint("user_id", "provider", name="uq_ai_provider_keys_user_provider"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    provider = Column(String(20), nullable=False)        # anthropic, openai, gemini or openrouter
    ciphertext = Column(LargeBinary, nullable=False)     # the key, under this row's data key
    nonce = Column(LargeBinary, nullable=False)
    wrapped_key = Column(LargeBinary, nullable=False)    # the data key, under the master key
    wrap_nonce = Column(LargeBinary, nullable=False)
    key_version = Column(Integer, nullable=False, default=1, server_default="1")   # which master key wrapped it
    last4 = Column(String(4), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    last_used_at = Column(DateTime(timezone=True), nullable=True)
    last_used_for = Column(String(40), nullable=True)    # the task of the latest call, such as script_review


class AiSettings(Base):
    """A user's AI choices. Nothing here is secret."""
    __tablename__ = "ai_settings"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True)
    provider = Column(String(20), nullable=True)         # NULL uses the first provider with a key
    deep_model = Column(String(80), nullable=True)       # full reviews; NULL is the provider's default
    quick_model = Column(String(80), nullable=True)      # quick questions
    monthly_cap_cents = Column(Integer, nullable=False, default=500, server_default="500")
    tone = Column(String(10), nullable=False, default="direct", server_default="direct")   # gentle or direct
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class AiUsage(Base):
    """One call made with a user's key: what it was for and what it cost them, estimated."""
    __tablename__ = "ai_usage"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    storyboard_id = Column(Integer, ForeignKey("storyboards.id", ondelete="SET NULL"), nullable=True, index=True)
    provider = Column(String(20), nullable=False)
    model = Column(String(80), nullable=False)
    task = Column(String(40), nullable=False)
    input_tokens = Column(Integer, nullable=False, default=0, server_default="0")
    output_tokens = Column(Integer, nullable=False, default=0, server_default="0")
    cost_microdollars = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)

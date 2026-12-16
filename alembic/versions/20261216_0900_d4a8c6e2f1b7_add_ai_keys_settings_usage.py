"""add_ai_keys_settings_usage

AI on a user's own account (issues #158, #159, #625, #626): encrypted
provider keys, the choices that follow the account, a usage record, and
what the coach checked on a finding.

Revision ID: d4a8c6e2f1b7
Revises: c2f7a4e9d1b3
Create Date: 2026-12-16 09:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'd4a8c6e2f1b7'
down_revision: Union[str, None] = 'c2f7a4e9d1b3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'ai_provider_keys',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('provider', sa.String(20), nullable=False),
        sa.Column('ciphertext', sa.LargeBinary(), nullable=False),
        sa.Column('nonce', sa.LargeBinary(), nullable=False),
        sa.Column('wrapped_key', sa.LargeBinary(), nullable=False),
        sa.Column('wrap_nonce', sa.LargeBinary(), nullable=False),
        sa.Column('key_version', sa.Integer(), nullable=False, server_default='1'),
        sa.Column('last4', sa.String(4), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('last_used_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('last_used_for', sa.String(40), nullable=True),
        sa.UniqueConstraint('user_id', 'provider', name='uq_ai_provider_keys_user_provider'),
    )
    op.create_index('ix_ai_provider_keys_user_id', 'ai_provider_keys', ['user_id'])
    op.create_table(
        'ai_settings',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False, unique=True),
        sa.Column('provider', sa.String(20), nullable=True),
        sa.Column('deep_model', sa.String(80), nullable=True),
        sa.Column('quick_model', sa.String(80), nullable=True),
        sa.Column('monthly_cap_cents', sa.Integer(), nullable=False, server_default='500'),
        sa.Column('tone', sa.String(10), nullable=False, server_default='direct'),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_table(
        'ai_usage',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('storyboard_id', sa.Integer(), sa.ForeignKey('storyboards.id', ondelete='SET NULL'), nullable=True),
        sa.Column('provider', sa.String(20), nullable=False),
        sa.Column('model', sa.String(80), nullable=False),
        sa.Column('task', sa.String(40), nullable=False),
        sa.Column('input_tokens', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('output_tokens', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('cost_microdollars', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index('ix_ai_usage_user_id', 'ai_usage', ['user_id'])
    op.create_index('ix_ai_usage_storyboard_id', 'ai_usage', ['storyboard_id'])
    op.create_index('ix_ai_usage_created_at', 'ai_usage', ['created_at'])
    with op.batch_alter_table('script_findings') as batch:
        batch.add_column(sa.Column('category', sa.String(20), nullable=True))
        batch.add_column(sa.Column('written_model', sa.String(80), nullable=True))
    with op.batch_alter_table('impact_scores') as batch:
        batch.add_column(sa.Column('written_model', sa.String(80), nullable=True))
        batch.add_column(sa.Column('advisory', sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    with op.batch_alter_table('impact_scores') as batch:
        batch.drop_column('advisory')
        batch.drop_column('written_model')
    with op.batch_alter_table('script_findings') as batch:
        batch.drop_column('written_model')
        batch.drop_column('category')
    op.drop_table('ai_usage')
    op.drop_table('ai_settings')
    op.drop_table('ai_provider_keys')

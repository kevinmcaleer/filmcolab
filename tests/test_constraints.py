"""
Database constraints and atomic handlers from the codebase review (#65).
"""
import pytest
from fastapi import status
from sqlalchemy.exc import IntegrityError

from app.models import Account, AccountType, Card, Storyboard, User
from app.models.character import CardCast, Character


def test_a_user_has_one_account(db, test_user):
    db.add(Account(user_id=test_user.id, account_type=AccountType.PRO))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()


def test_a_character_is_linked_to_a_card_once(db, test_user):
    sb = Storyboard(user_id=test_user.id, title="Cast")
    db.add(sb)
    db.flush()
    card = Card(storyboard_id=sb.id, title="Shot", markdown_content="", position=1)
    character = Character(user_id=test_user.id, name="Kev")
    db.add_all([card, character])
    db.flush()
    db.add_all([CardCast(card_id=card.id, character_id=character.id),
                CardCast(card_id=card.id, character_id=character.id)])
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()


def test_registration_leaves_no_user_without_an_account(client, db, monkeypatch):
    """A failure while making the account rolls the new user back too."""
    real_add = type(db).add

    def failing_add(self, instance, *args, **kwargs):
        if isinstance(instance, Account):
            raise RuntimeError("account table unavailable")
        return real_add(self, instance, *args, **kwargs)

    monkeypatch.setattr(type(db), "add", failing_add)
    with pytest.raises(RuntimeError):
        client.post("/api/auth/register", json={
            "username": "halfway", "email": "halfway@example.com", "password": "password123"})
    monkeypatch.setattr(type(db), "add", real_add)
    db.expire_all()
    assert db.query(User).filter(User.username == "halfway").first() is None


def test_registration_makes_a_user_and_a_free_account(client, db):
    response = client.post("/api/auth/register", json={
        "username": "whole", "email": "whole@example.com", "password": "password123"})
    assert response.status_code == status.HTTP_201_CREATED
    user = db.query(User).filter(User.username == "whole").one()
    assert db.query(Account).filter(Account.user_id == user.id).one().account_type == AccountType.FREE

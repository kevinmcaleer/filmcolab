"""
The Billing page and the export endpoints agree for every plan (issue #335):
every plan can export to Final Cut Pro, and the plan table says so.
"""
import re

import pytest

SCRIPT = "### INT. WORKSHOP - DAY\n\n! CLOSE ON\n\nEver wanted a robot arm?\n"
PLAN_HEADERS = ["auth_headers", "premium_auth_headers", "pro_auth_headers"]


def billing_plan_features(client) -> dict:
    """Each plan's feature lines on the Billing page, by plan id."""
    html = client.get("/billing").text
    plans = {}
    for plan, body in re.findall(r'<section class="plan-card" id="plan-(\w+)".*?<ul class="plan-card-features">(.*?)</ul>',
                                 html, re.S):
        plans[plan] = [re.sub(r"<[^>]+>", "", item).strip() for item in re.findall(r"<li[^>]*>(.*?)</li>", body, re.S)]
    return plans


def test_billing_lists_final_cut_pro_export_on_every_plan(client):
    plans = billing_plan_features(client)
    assert set(plans) == {"free", "premium", "pro"}
    for plan, features in plans.items():
        assert "Final Cut Pro export" in features, plan
        assert not any("No Final Cut Pro" in f for f in features), plan


@pytest.mark.parametrize("headers_fixture", PLAN_HEADERS)
def test_every_plan_can_export_to_final_cut_pro(client, request, headers_fixture):
    headers = request.getfixturevalue(headers_fixture)
    project = client.post("/api/storyboards", headers=headers, json={"title": "Arm"}).json()
    client.put(f"/api/script/storyboards/{project['id']}/markdown", headers=headers, json={"markdown": SCRIPT})
    response = client.get(f"/api/export/storyboards/{project['id']}/fcpxml", headers=headers)
    assert response.status_code == 200, response.text
    assert response.content

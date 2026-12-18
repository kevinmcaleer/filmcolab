"""
Script checks (issue #457): review notes and fact checks pinned to the lines
they quote, and the impact score whose Revise verdict holds the Publish
stage's agent steps until the creator clears it or a re-score says ship.

A finding is placed by finding its quote in the script, exactly or with
spacing and case ignored; one whose text has gone is unplaced, not lost.
A new pass of the same kind replaces the open findings of earlier passes:
those whose quote has gone count as fixed by the script of the day.
"""
import re
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models import ImpactScore, ScriptFinding, Storyboard

KINDS = ("review", "fact_check")
KIND_LABELS = {"review": "Review", "fact_check": "Fact check"}
SEVERITIES = ("high", "medium", "low")
STATUSES = ("open", "accepted", "fixed", "dismissed", "replaced")
TO_DO = ("open", "accepted")
VERDICTS = ("ship", "revise")
PERSON = "person"


class PeopleOnly(Exception):
    """Only a person can let a Revise verdict through."""


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ---- placing quotes ----

def _loose(quote: str) -> Optional[re.Pattern]:
    words = re.findall(r"\w+|[^\w\s]", quote or "")
    if not words:
        return None
    return re.compile(r"[\s*_`>#-]*".join(re.escape(word) for word in words), re.I)


def place(quote: str, script: str) -> Optional[Tuple[int, int]]:
    """(from, to) of the quote in the script: exactly, or ignoring spacing, case and markup between words."""
    quote = (quote or "").strip()
    if not quote or not script:
        return None
    at = script.find(quote)
    if at >= 0:
        return at, at + len(quote)
    pattern = _loose(quote)
    match = pattern.search(script) if pattern else None
    return (match.start(), match.end()) if match else None


# ---- findings ----

def findings_of(db: Session, storyboard_id: int) -> List[ScriptFinding]:
    return db.query(ScriptFinding).filter(ScriptFinding.storyboard_id == storyboard_id) \
        .order_by(ScriptFinding.pass_number.desc(), ScriptFinding.id).all()


def finding_dict(finding: ScriptFinding, script: str) -> dict:
    where = place(finding.quote, script)
    return {
        "id": finding.id, "kind": finding.kind, "kind_label": KIND_LABELS.get(finding.kind, finding.kind),
        "pass_number": finding.pass_number, "quote": finding.quote, "finding": finding.finding,
        "severity": finding.severity, "category": finding.category, "rule": finding.rule, "verdict": finding.verdict,
        "source": finding.source,
        "suggestion": finding.suggestion, "status": finding.status, "reason": finding.reason,
        "written_by": finding.written_by, "written_source": finding.written_source,
        "written_model": finding.written_model,
        "placed": where is not None, "from": where[0] if where else None, "to": where[1] if where else None,
        "created_at": finding.created_at, "closed_by": finding.closed_by, "closed_at": finding.closed_at,
        "script_saved_at": finding.script_saved_at, "closed_script_saved_at": finding.closed_script_saved_at,
    }


def _close(finding: ScriptFinding, status: str, who: str, storyboard: Storyboard, now: datetime) -> None:
    finding.status = status
    finding.closed_by = who
    finding.closed_at = now
    finding.closed_script_saved_at = storyboard.script_saved_at


def add_findings(db: Session, storyboard: Storyboard, kind: str, items: List[dict], writer: str, source: str,
                 replace_earlier: bool = True, model: Optional[str] = None) -> List[ScriptFinding]:
    """
    A new pass of findings of one kind. With `replace_earlier`, the open
    findings of earlier passes close: fixed if their quote has gone from the
    script, replaced if it is still there. Commits.
    """
    now = _now()
    script = storyboard.script_markdown or ""
    last = db.query(ScriptFinding.pass_number).filter(ScriptFinding.storyboard_id == storyboard.id,
                                                     ScriptFinding.kind == kind) \
        .order_by(ScriptFinding.pass_number.desc()).first()
    number = (last.pass_number + 1) if last else 1
    if replace_earlier:
        for old in db.query(ScriptFinding).filter(ScriptFinding.storyboard_id == storyboard.id,
                                                  ScriptFinding.kind == kind,
                                                  ScriptFinding.status.in_(TO_DO)).all():
            _close(old, "replaced" if place(old.quote, script) else "fixed", writer, storyboard, now)
    added = []
    for item in items:
        finding = ScriptFinding(
            storyboard_id=storyboard.id, kind=kind, pass_number=number, quote=(item.get("quote") or "").strip(),
            finding=item["finding"].strip(), severity=item.get("severity"), category=item.get("category"),
            rule=item.get("rule"), verdict=item.get("verdict"), written_model=model,
            source=item.get("source"), suggestion=item.get("suggestion"), status="open", written_by=writer,
            written_source=source, script_saved_at=storyboard.script_saved_at, created_at=now)
        db.add(finding)
        added.append(finding)
    db.commit()
    for finding in added:
        db.refresh(finding)
    return added


def change_finding(db: Session, storyboard: Storyboard, finding: ScriptFinding, status: str,
                   reason: Optional[str], who: str) -> ScriptFinding:
    """Accept, mark fixed, dismiss (with a reason) or reopen a finding. Commits."""
    if status in TO_DO:
        finding.status = status
        finding.closed_by = finding.closed_at = finding.closed_script_saved_at = None
        finding.reason = None
    else:
        _close(finding, status, who, storyboard, _now())
        finding.reason = (reason or "").strip() or None if status == "dismissed" else None
    db.commit()
    db.refresh(finding)
    return finding


def counts(findings: List[ScriptFinding], script: str) -> Dict[str, int]:
    to_do = [f for f in findings if f.status in TO_DO]
    return {
        "open": len(to_do),
        "review": sum(f.kind == "review" for f in to_do),
        "fact_check": sum(f.kind == "fact_check" for f in to_do),
        "unplaced": sum(place(f.quote, script) is None for f in to_do),
        "closed": len(findings) - len(to_do),
    }


def open_count(db: Session, storyboard_id: int) -> int:
    return db.query(ScriptFinding.id).filter(ScriptFinding.storyboard_id == storyboard_id,
                                             ScriptFinding.status.in_(TO_DO)).count()


# ---- impact score and the hold on Publish ----

def latest_score(db: Session, storyboard_id: int) -> Optional[ImpactScore]:
    return db.query(ImpactScore).filter(ImpactScore.storyboard_id == storyboard_id) \
        .order_by(ImpactScore.created_at.desc(), ImpactScore.id.desc()).first()


def score_dict(score: Optional[ImpactScore]) -> Optional[dict]:
    if score is None:
        return None
    return {
        "id": score.id, "overall": score.overall, "verdict": score.verdict, "dimensions": score.dimensions or [],
        "summary": score.summary, "written_by": score.written_by, "written_source": score.written_source,
        "written_model": score.written_model,
        "cleared_by": score.cleared_by, "cleared_at": score.cleared_at, "created_at": score.created_at,
        "advisory": bool(score.advisory),
        "holds_publish": _holds(score),
    }


def _holds(score: ImpactScore) -> bool:
    """A Revise holds the Publish steps until a person lets it through, unless it was only advice."""
    return score.verdict == "revise" and score.cleared_at is None and not score.advisory


def set_score(db: Session, storyboard: Storyboard, verdict: str, overall: Optional[int], dimensions: List[dict],
              summary: Optional[str], writer: str, source: str, model: Optional[str] = None,
              advisory: bool = False) -> ImpactScore:
    score = ImpactScore(storyboard_id=storyboard.id, verdict=verdict, overall=overall, dimensions=dimensions or None,
                        summary=(summary or "").strip() or None, written_by=writer, written_source=source,
                        written_model=model, advisory=advisory, created_at=_now())
    db.add(score)
    db.commit()
    db.refresh(score)
    return score


def clear_hold(db: Session, score: ImpactScore, who: str, source: str) -> ImpactScore:
    if source != PERSON:
        raise PeopleOnly()
    score.cleared_by = who
    score.cleared_at = _now()
    db.commit()
    db.refresh(score)
    return score


def publish_held(db: Session, storyboard_id: int) -> bool:
    score = latest_score(db, storyboard_id)
    return bool(score and _holds(score))


HOLD_MESSAGE = ("The impact score says revise, so the Publish steps wait. Revise the script and score it again, "
                "or ask the creator to let it through.")


# ---- from the pipeline's notes ----

VERDICT_LINE = re.compile(r"verdict\W*\s*(ship|revise)\b", re.I)
OVERALL_LINE = re.compile(r"overall\W*\s*(\d{1,3})\s*(?:/\s*100)?", re.I)


def score_from_markdown(markdown: str) -> Optional[dict]:
    """
    The verdict, overall score and dimensions of an impact score note
    (`## VERDICT: SHIP`, `## Overall: 73/100` and a table of dimensions with
    score and weight columns), or None when it has no verdict.
    """
    verdict = VERDICT_LINE.search(markdown or "")
    if not verdict:
        return None
    overall = OVERALL_LINE.search(markdown)
    dimensions = []
    rows = _table(markdown)
    if rows:
        header = [cell.lower() for cell in rows[0]]
        col = lambda *names: next((i for i, cell in enumerate(header) if any(n in cell for n in names)), None)
        name_col, score_col, weight_col, note_col = col("dimension", "criteri", "area"), col("score"), \
            col("weight"), col("note", "why", "comment")
        if name_col is not None and score_col is not None:
            for row in rows[1:]:
                pick = lambda i: row[i].strip() if i is not None and i < len(row) else ""
                number = re.search(r"\d+(?:\.\d+)?", pick(score_col))
                if pick(name_col) and number:
                    weight = re.search(r"\d+(?:\.\d+)?", pick(weight_col))
                    dimensions.append({"name": re.sub(r"\*\*", "", pick(name_col))[:80],
                                       "score": float(number.group()),
                                       "weight": float(weight.group()) if weight else None,
                                       "note": pick(note_col)[:300] or None})
    value = int(overall.group(1)) if overall else None
    return {"verdict": verdict.group(1).lower(), "overall": value if value is None or value <= 100 else None,
            "dimensions": dimensions}


def _table(markdown: str) -> List[List[str]]:
    rows = []
    for line in (markdown or "").splitlines():
        line = line.strip()
        if not line.startswith("|"):
            if rows:
                break
            continue
        if re.match(r"^\|[\s:|-]+\|?$", line):
            continue
        rows.append([cell.strip() for cell in line.strip("|").split("|")])
    return rows


CONFIRMED = {"ok", "verified", "correct", "true", "accurate", "confirmed", "supported", "pass", "passed"}


def fact_checks_from_markdown(markdown: str) -> List[dict]:
    """The rows of a fact check note's table (# | Claim | Line | Verdict | Source | Note) as findings."""
    rows = _table(markdown)
    if not rows:
        return []
    header = [cell.lower() for cell in rows[0]]
    col = lambda *names: next((i for i, cell in enumerate(header) if any(n in cell for n in names)), None)
    claim, verdict, source, note = col("claim", "quote"), col("verdict", "status"), col("source"), \
        col("note", "finding", "comment")
    if claim is None:
        return []
    found = []
    for row in rows[1:]:
        pick = lambda i: row[i].strip() if i is not None and i < len(row) else ""
        quote = pick(claim).strip('"“”')
        if not quote:
            continue
        said = pick(verdict)
        if re.sub(r"[^a-z ]", "", said.lower()).strip() in CONFIRMED:
            continue  # nothing to do on a claim that checks out
        found.append({"quote": quote[:2000], "verdict": said[:40] or None, "source": pick(source)[:1000] or None,
                      "finding": pick(note) or (f"{said}: {quote}" if said else quote)})
    return found


def from_document(db: Session, storyboard: Storyboard, kind: str, markdown: str, writer: str, source: str) -> None:
    """
    A pipeline wrote its fact check or impact score note: keep its findings or
    its score too, so they show on the script and gate Publish.
    """
    if kind == "fact_check":
        found = fact_checks_from_markdown(markdown)
        if found:
            add_findings(db, storyboard, "fact_check", found, writer, source)
    elif kind == "impact_score":
        parsed = score_from_markdown(markdown)
        if parsed:
            set_score(db, storyboard, parsed["verdict"], parsed["overall"], parsed["dimensions"], None, writer,
                      source)

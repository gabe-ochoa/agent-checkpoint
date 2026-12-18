from datetime import datetime
from pathlib import Path
from typing import Any

from .core import STALE_CHECK_HOURS, stale_checks


def _result_time(entry):
    """A pending check can be completed in place, out of list order."""
    if isinstance(entry, dict) and entry.get("status") in ("passed", "failed", "manual"):
        try:
            stamp = datetime.fromisoformat(entry["completed_at"])
            if stamp.tzinfo is not None:
                return (2, stamp)
        except (KeyError, TypeError, ValueError):
            pass
        return (1, None)
    return (0, None)


def _compact_context(record, header, warnings, rendered, limit):
    checks = record.get("verification") or []
    times = [_result_time(check) for check in checks]
    # Without comparable timestamps a partial list can hide a newer failure.
    completed = [stamp for rank, stamp in times if rank]
    uncertain = None in completed or len(set(completed)) != len(completed)
    order = "check order uncertain" if uncertain else "newest first"
    notice = (
        f"Context shortened ({order}). "
        "Read the full JSON via resume without --context before acting."
    )
    current = [*header, *warnings, notice]
    if record.get("blocker"):
        current.append("Blocker: " + record["blocker"])
    current.append("Next action: " + record.get("next_action", ""))
    text = "\n".join(current)
    if len(text) > limit:
        # Never show half of an instruction or separate it from its constraints.
        name = record.get("name") or record.get("id")
        return "\n".join([notice, *warnings, f"Unfinished task {name}"])[:limit]

    # Prefer a recent result and decision before filling space with older items.
    # Pop from the end so equal or absent timestamps favor the later slot.
    results = [value for _, value in sorted(zip(times, rendered), key=lambda pair: pair[0])]
    if uncertain:
        results = ["; ".join(reversed(results))]
    decisions = list(record.get("decisions") or [])
    while results or decisions:
        if results:
            line = "\nVerification: " + results.pop()
            if len(text) + len(line) <= limit:
                text += line
            else:
                results.clear()  # Never substitute an older check for an omitted result.
        if decisions:
            line = "\nDecision: " + decisions.pop()
            if len(text) + len(line) <= limit:
                text += line
            else:
                decisions.clear()
    return text


def checkpoint_context(record: dict[str, Any], token_limit: int = 2000) -> str:
    max_chars = max(1000, token_limit * 4)
    name = record.get("name") or record.get("id")
    status = record.get("status")
    heading = f"Unfinished task {name}"
    if status == "complete":
        heading = f"Completed task {name}"
    elif status == "closed":
        heading = f"Closed task {name} ({record.get('close_reason') or 'unspecified'})"
    lines = [
        f"{heading}: {record.get('goal', '')}",
        f"Repository: {record.get('repo', '')}",
        f"Branch/HEAD: {record.get('branch', '')} {record.get('head', '')[:12]}",
    ]
    warnings = []
    if record.get("diverged"):
        warnings.append(
            "Warning: the current branch, HEAD, or checkout differs from the checkpoint."
        )
    header = lines.copy()
    lines.extend(warnings)
    # Terminal records retain historical instructions for JSON and the work log.
    if status in ("complete", "closed"):
        if record.get("outcome"):
            lines.append("Outcome: " + record["outcome"])
        return "\n".join(lines)[:max_chars]
    if record.get("decisions"):
        lines.append("Decisions: " + "; ".join(record["decisions"]))
    rendered = []
    if record.get("verification"):
        for evidence in record["verification"]:
            if isinstance(evidence, dict):
                rendered.append(
                    f"{evidence.get('command', '')} [{evidence.get('status', 'pending')}]"
                )
            else:
                rendered.append(str(evidence))
        lines.append("Verification: " + "; ".join(rendered))
        if stale := stale_checks(record):
            warning = f"Warning: {stale} check(s) pending for over {STALE_CHECK_HOURS}h."
            warnings.append(warning)
            lines.append(warning)
    if record.get("blocker"):
        lines.append("Blocker: " + record["blocker"])
    if record.get("blocker_history"):
        earlier = [item.get("blocker", "") for item in record["blocker_history"][-3:]]
        lines.append("Earlier blockers (resolved): " + "; ".join(earlier))
    lines.append("Next action: " + record.get("next_action", ""))
    text = "\n".join(lines)
    if len(text) <= max_chars:
        return text
    return _compact_context(record, header, warnings, rendered, max_chars)


def render_work_log(entries: list[dict[str, Any]]) -> str:
    if not entries:
        return "No finished work in range."
    lines = ["# Work log", ""]
    for entry in entries:
        repo = Path(str(entry.get("repo", ""))).name
        lines.append(
            f"## {entry['finished_at'][:10]} {entry.get('name') or entry['id']} ({entry['outcome_status']})"
        )
        lines.append("")
        lines.append(
            f"- Repo: {repo} on {entry.get('branch') or '?'} at {str(entry.get('head', ''))[:8]}"
            f", started {str(entry.get('created_at', ''))[:10]}"
        )
        lines.append(f"- Goal: {' '.join(str(entry.get('goal', '')).split())}")
        if entry.get("outcome"):
            lines.append(f"- Outcome: {entry['outcome']}")
        if entry.get("artifacts"):
            lines.append(
                "- Artifacts: " + ", ".join(f"`{item}`" for item in entry["artifacts"])
            )
        if entry.get("decisions"):
            lines.append("- Decisions:")
            lines += [f"  - {decision}" for decision in entry["decisions"]]
        if entry.get("blockers_seen"):
            lines.append("- Blockers hit: " + "; ".join(entry["blockers_seen"]))
        checks = [
            item
            for item in entry.get("verification", [])
            if isinstance(item, dict)
            and item.get("status") in {"passed", "failed", "manual"}
        ]
        if checks:
            lines.append(
                "- Verification: "
                + "; ".join(
                    f"{item.get('command', '')} [{item.get('status')}]"
                    for item in checks[-5:]
                )
            )
        if entry.get("folded"):
            lines.append(
                f"- Also covers {len(entry['folded'])} superseded checkpoint(s)"
            )
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"

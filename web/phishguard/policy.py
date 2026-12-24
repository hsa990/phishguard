"""The rules an action must pass before a person is even asked, and again before it runs.

Approval is a person saying yes to what is on the card. These rules make sure
that what is on the card is about this email, so a confused or manipulated
model cannot put someone else's address, domain or file in front of them.
"""

from __future__ import annotations

from .email_parser import one_line
from .phish_tools import ALLOWLIST, FREEMAIL, HOSTNAME, SLA_HOURS, WRITE_TOOLS, _on_domain
from .TinyAgent.reasoning import SEVERITY, VERDICTS
from .TinyAgent.tools import ToolInputError


def uncertain(decision: dict) -> bool:
    """A split vote, or a verdict the rule check still objects to."""
    return decision["confidence"] < 0.6 or not decision["verifier_agrees"]


def effective_decision(state: dict) -> dict | None:
    """The senior analyst's decision if there is one, otherwise tier 1's.

    If tier 1 was uncertain and the senior analyst reached no verdict either,
    there is no verdict, and a person has to look.
    """
    senior, tier1 = state["decisions"].get("senior"), state["decisions"].get("tier1")
    if senior and senior["verdict"]:
        return senior
    if not tier1 or not tier1["verdict"] or (state.get("senior_failed") and uncertain(tier1)):
        return None
    return tier1


def must_escalate(state: dict) -> bool:
    decision = effective_decision(state)
    return bool(decision) and uncertain(decision) and not state["escalated"]


def check_target(name: str, args: dict, state: dict) -> None:
    if "email_file" in args and args["email_file"].strip() != state["email"]:
        raise ToolInputError(f"This run is only about {state['email']}. Use that file name.")


def block_refusal(domain: str, email) -> str | None:
    """Why this domain may not be blocked, or None."""
    if domain != email.domain or not HOSTNAME.fullmatch(domain):
        return "Only the domain that sent this email can be blocked."
    if any(_on_domain(domain, d) for d in ALLOWLIST):
        return f"Refused: {domain} is on the allowlist."
    if domain in FREEMAIL:
        return f"Refused: {domain} is a public mail provider, blocking it would block everyone who uses it."
    return None


def check_action(name: str, args: dict, state: dict, email) -> tuple[dict, list[str]]:
    """Returns the exact arguments to be approved and any warnings for the card."""
    assert name in WRITE_TOOLS
    done = state["actions"]
    if name in done:
        raise ToolInputError(f"{name} was already {done[name]} in this run. Do not request it again. "
                             "Continue with the next step, or finish with a short summary.")
    decision = effective_decision(state)
    if not decision and state["escalated"]:
        raise ToolInputError("No verdict was reached, so no action can be requested. A person needs to look at this "
                             "email. Finish with a short summary.")
    if not decision:
        raise ToolInputError("There is no recorded verdict for this email, so no action can be requested. "
                             "Call decide_verdict first. If it could not decide, call escalate_to_senior.")
    if must_escalate(state):
        raise ToolInputError("This verdict is uncertain, so no action can be requested yet. Call escalate_to_senior "
                             "first, then act on the senior analyst's opinion.")
    args = {k: one_line(v, 600) for k, v in args.items()}
    warnings, verdict = [], decision["verdict"]
    if not decision["verifier_agrees"]:
        warnings.append(f"The rule check disagrees with the verdict {verdict}: {decision['verifier_note']}")
    if decision["confidence"] < 0.6:
        warnings.append(f"Only {decision['confidence']:.0%} of the samples agreed on this verdict.")

    if name in ("quarantine_email", "clear_email"):
        other = "clear_email" if name == "quarantine_email" else "quarantine_email"
        if done.get(other) == "executed":
            raise ToolInputError("This email has already been moved. Continue with the next step.")
        if (name == "clear_email") != (verdict == "Legitimate"):
            warnings.append(f"The recorded verdict is {verdict}, which does not match this action.")

    elif name == "open_ticket":
        args["verdict"] = next((v for v in VERDICTS if v.lower() == args["verdict"].lower()), None)
        args["severity"] = next((s for s in SLA_HOURS if s.lower() == args["severity"].lower()), None)
        if not args["verdict"] or not args["severity"]:
            raise ToolInputError("verdict must be Phishing, Suspicious or Legitimate, and severity must be High, "
                                 "Medium or Low.")
        if args["verdict"] != verdict:
            warnings.append(f"The ticket says {args['verdict']}, but the recorded verdict is {verdict}.")
        if args["severity"] != SEVERITY[args["verdict"]]:
            warnings.append(f"{args['verdict']} is normally {SEVERITY[args['verdict']]} severity, not "
                            f"{args['severity']}.")

    elif name == "draft_user_warning":
        ticket = state.get("ticket")
        if not ticket:
            raise ToolInputError("A warning needs an open ticket. If the ticket was denied, skip the warning.")
        if ticket["verdict"] == "Legitimate":
            raise ToolInputError("A warning is only for Phishing or Suspicious emails. Skip it.")
        if not email.to:
            raise ToolInputError("This email has no readable To address, so there is nobody to warn. Skip it.")
        if args["recipient"].lower() != email.to:
            raise ToolInputError(f"The warning can only go to the person who received the email: {email.to}")
        args = {"ticket_id": ticket["ticket_id"], "recipient": email.to}

    elif name == "block_sender":
        if not state["block_requested"]:
            raise ToolInputError("The user did not ask for the sender to be blocked. Skip it.")
        if verdict != "Phishing":
            raise ToolInputError(f"The user asked for a block only if the verdict is Phishing. It is {verdict}. Skip it.")
        domain = args["domain"].lower().lstrip("@").rstrip(".")
        refusal = block_refusal(domain, email)
        if refusal:
            raise ToolInputError(refusal)
        args = {"domain": domain}
    return args, warnings


def unfinished(state: dict, email) -> list[str]:
    """What the agent still has to do. Decided here, not by the model saying it is done."""
    decisions, done = state["decisions"], state["actions"]
    decision = effective_decision(state)
    if not decision:
        if "tier1" not in decisions:
            return ["decide_verdict"]
        return [] if state["escalated"] else ["escalate_to_senior"]
    if must_escalate(state):
        return ["escalate_to_senior"]
    todo = []
    if "quarantine_email" not in done and "clear_email" not in done:
        todo.append("clear_email" if decision["verdict"] == "Legitimate" else "quarantine_email")
    if "open_ticket" not in done:
        todo.append("open_ticket")
    ticket = state.get("ticket")
    if ticket and ticket["verdict"] != "Legitimate" and email.to and "draft_user_warning" not in done:
        todo.append("draft_user_warning")
    if (state["block_requested"] and decision["verdict"] == "Phishing" and "block_sender" not in done
            and not block_refusal(email.domain, email)):
        todo.append("block_sender")
    return todo

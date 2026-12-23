"""phish_tools.py: everything the agent can actually do.

Each public function here becomes one tool. The docstring and the type hints
ARE the interface the model sees, because tools.py builds the schema from them
with `inspect`. So a vague docstring produces a tool the model misuses, and
there is no separate list of definitions that can drift from the code.

The tools fall into three kinds, and the split is the main design decision in
this file:

    CHECKS      gather evidence. Deterministic Python, no model involved.
                check_sender, check_links, check_identity, check_history
    REASONING   hand the evidence to the model to be weighed.
                decide_verdict, recall_similar_cases
    ACTIONS     change something on disk. These require approval.
                quarantine_email, clear_email, open_ticket, draft_user_warning,
                block_sender

Why it is split that way: the model is good at judging language and weighing
several weak signals at once. It is unreliable at applying the same rule the
same way every time. So the facts are measured in Python, the judgement is left
to the model, and the arithmetic (scores, SLA dates, edit distances) never
touches the model at all.

What gets written, all under workspace/:
    inbox/        emails waiting for triage
    quarantine/   judged phishing or suspicious. Moved, never deleted
    cleared/      judged legitimate
    drafts/       warning notices. Written to disk, never sent
    tickets.csv   one row per triaged email, with severity and SLA deadline
    audit_log.txt every action, timestamped
    blocklist.txt, allowlist.txt

Long-term memory (case_memory.json) sits outside workspace/ on purpose, so a
--reset clears the work but keeps what the agent has learned.
"""

from __future__ import annotations

import csv
import os
import re
import shutil
from datetime import datetime, timedelta
from email import policy
from email.parser import BytesParser

WORKSPACE = "workspace"
INBOX = os.path.join(WORKSPACE, "inbox")
QUARANTINE = os.path.join(WORKSPACE, "quarantine")
CLEARED = os.path.join(WORKSPACE, "cleared")
DRAFTS = os.path.join(WORKSPACE, "drafts")
TICKETS = os.path.join(WORKSPACE, "tickets.csv")
BLOCKLIST = os.path.join(WORKSPACE, "blocklist.txt")
ALLOWLIST = os.path.join(WORKSPACE, "allowlist.txt")
AUDIT = os.path.join(WORKSPACE, "audit_log.txt")

TICKET_FIELDS = ["ticket_id", "email_file", "sender", "subject", "verdict",
                 "severity", "indicators", "opened_at", "sla_due", "status"]

# Hours to respond, by severity
SLA_HOURS = {"High": 4, "Medium": 24, "Low": 72}

SHORTENERS = ["bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd", "buff.ly", "rebrand.ly"]
RISKY_EXTENSIONS = [".exe", ".scr", ".js", ".vbs", ".jar", ".iso", ".hta", ".bat", ".cmd", ".zip"]
URGENCY_WORDS = ["urgent", "immediately", "within 24 hours", "suspended", "verify now",
                 "account will be closed", "final notice", "act now", "expires today"]

# Free mail providers. An executive writing from one of these is a signal on its
# own, because a real company address would be on the company's own domain.
FREEMAIL = {"gmail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com",
            "protonmail.com", "mail.com", "gmx.com", "aol.com", "yandex.com"}

# What a business email compromise is actually after. The ask is the attack:
# everything else in the message exists to make this one request go through.
FINANCIAL_ASKS = {
    "a wire transfer or payment": ["wire transfer", "wire the", "transfer the funds",
                                   "make a payment", "process the payment", "send the payment",
                                   "remit", "funds transfer"],
    "a change to bank details": ["bank details", "banking details", "account details have changed",
                                 "update the account", "new account number", "change the beneficiary",
                                 "updated bank"],
    "gift cards": ["gift card", "gift cards", "itunes card", "steam card", "voucher codes"],
    "payroll redirection": ["direct deposit", "payroll", "change my salary", "where my salary"],
    "personal or tax data": ["w-2", "w2 forms", "tax forms", "employee records",
                             "list of employees", "payroll data", "national id"],
    "credentials": ["your password", "sign in to", "verify your account", "confirm your identity"],
}


# ---------------------------------------------------------------------------
# Helpers (not tools)
# ---------------------------------------------------------------------------
def _ensure() -> None:
    for folder in (INBOX, QUARANTINE, CLEARED, DRAFTS):
        os.makedirs(folder, exist_ok=True)
    if not os.path.exists(TICKETS):
        with open(TICKETS, "w", newline="", encoding="utf-8") as f:
            csv.DictWriter(f, fieldnames=TICKET_FIELDS).writeheader()
    for path, default in [(BLOCKLIST, ""), (ALLOWLIST, "kau.edu.sa\ncompany.com\nmicrosoft.com\npaypal.com\n")]:
        if not os.path.exists(path):
            with open(path, "w", encoding="utf-8") as f:
                f.write(default)


def _log(action: str, detail: str) -> None:
    _ensure()
    with open(AUDIT, "a", encoding="utf-8") as f:
        f.write(f"{datetime.now().isoformat(timespec='seconds')} | {action} | {detail}\n")


def _find(filename: str) -> str | None:
    _ensure()
    for folder in (INBOX, QUARANTINE, CLEARED):
        path = os.path.join(folder, os.path.basename(filename))
        if os.path.exists(path):
            return path
    return None


def _parse(path: str) -> dict:
    with open(path, "rb") as f:
        msg = BytesParser(policy=policy.default).parse(f)
    body = ""
    if msg.is_multipart():
        for part in msg.walk():
            if part.get_content_type() == "text/plain":
                body += part.get_content()
    else:
        body = msg.get_content()

    attachments = [p.get_filename() for p in msg.iter_attachments() if p.get_filename()]
    links = re.findall(r"https?://[^\s>\"')]+", body)

    # "From" is two separate things: a display name anyone can type, and the
    # address that actually sent it. Keeping them apart is what makes display
    # name spoofing detectable later.
    sender = msg.get("From", "")
    address = re.search(r"[\w\.\-\+]+@[\w\.\-]+", sender)
    display = sender.split("<")[0].strip().strip('"') if "<" in sender else ""

    # Reply-To is where an answer would actually go. When it differs from the
    # sender, someone wants the conversation moved somewhere they control.
    reply_to_raw = msg.get("Reply-To", "")
    reply_to = re.search(r"[\w\.\-\+]+@[\w\.\-]+", reply_to_raw)

    return {
        "file": os.path.basename(path),
        "from": sender,
        "display_name": display,
        "address": address.group(0) if address else "",
        "domain": address.group(0).split("@")[-1].lower() if address else "",
        "reply_to": reply_to.group(0) if reply_to else "",
        "subject": msg.get("Subject", ""),
        "body": body.strip(),
        "links": links,
        "attachments": attachments,
    }


def _lists() -> tuple[list[str], list[str]]:
    _ensure()
    allow = [l.strip().lower() for l in open(ALLOWLIST, encoding="utf-8") if l.strip()]
    block = [l.strip().lower() for l in open(BLOCKLIST, encoding="utf-8") if l.strip()]
    return allow, block


def _similar(a: str, b: str) -> int:
    """Rough edit distance, used to spot lookalike domains."""
    if abs(len(a) - len(b)) > 3:
        return 99
    previous = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        current = [i]
        for j, cb in enumerate(b, 1):
            current.append(min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (ca != cb)))
        previous = current
    return previous[-1]


# ---------------------------------------------------------------------------
# Read tools
# ---------------------------------------------------------------------------
def list_queue() -> str:
    """List the emails waiting for triage in the inbox."""
    _ensure()
    files = sorted(f for f in os.listdir(INBOX) if f.endswith((".eml", ".txt")))
    if not files:
        return "The inbox is empty."
    return f"{len(files)} emails waiting: " + ", ".join(files)


def read_email(email_file: str) -> str:
    """Read one email and return its sender, subject, body, links and attachments.

    Arguments:
        email_file: the file name, for example 001.eml
    """
    path = _find(email_file)
    if not path:
        return f"{email_file} not found."
    e = _parse(path)
    return (
        f"From: {e['from']}\nSubject: {e['subject']}\n"
        f"Links: {', '.join(e['links']) or 'none'}\n"
        f"Attachments: {', '.join(e['attachments']) or 'none'}\n"
        f"Body:\n{e['body'][:1200]}"
    )


def check_sender(email_file: str) -> str:
    """Check the sender domain against the allowlist, the blocklist and known lookalike patterns.

    Arguments:
        email_file: the file name, for example 001.eml
    """
    path = _find(email_file)
    if not path:
        return f"{email_file} not found."
    domain = _parse(path)["domain"]
    if not domain:
        return "No sender address could be read. Treat as suspicious."

    allow, block = _lists()
    findings = []
    if domain in block:
        findings.append("domain is on the blocklist, high risk")
    if domain in allow:
        return f"{domain} is on the allowlist, low risk."

    for trusted in allow:
        distance = _similar(domain, trusted)
        if 0 < distance <= 2:
            findings.append(f"domain closely resembles the trusted domain {trusted}, lookalike, high risk")
            break

    if re.search(r"\d", domain.split(".")[0]) and any(c.isalpha() for c in domain):
        findings.append("digits inside the domain name, common in lookalike domains")
    if domain.count("-") >= 2 or domain.count(".") >= 3:
        findings.append("unusual domain structure")
    if not findings:
        findings.append("not on any list, unknown sender, medium risk")
    return f"{domain}: " + "; ".join(findings)


def check_links(email_file: str) -> str:
    """Inspect the links, attachments and wording of an email for phishing indicators.

    Arguments:
        email_file: the file name, for example 001.eml
    """
    path = _find(email_file)
    if not path:
        return f"{email_file} not found."
    e = _parse(path)
    findings = []

    for link in e["links"]:
        host = link.split("/")[2].lower() if "://" in link else link
        if any(s in host for s in SHORTENERS):
            findings.append(f"shortened link {host}, real destination hidden")
        if re.match(r"^\d+\.\d+\.\d+\.\d+", host):
            findings.append(f"link points to a raw IP address {host}")
        if link.startswith("http://"):
            findings.append(f"unencrypted http link {host}")
        if "@" in link.split("://")[-1].split("/")[0]:
            findings.append("link contains an embedded username, often used to disguise the real host")

    for name in e["attachments"]:
        if any(name.lower().endswith(x) for x in RISKY_EXTENSIONS):
            findings.append(f"risky attachment type {name}")

    text = (e["subject"] + " " + e["body"]).lower()
    hits = [w for w in URGENCY_WORDS if w in text]
    if hits:
        findings.append("urgency wording: " + ", ".join(hits[:3]))
    if re.search(r"(password|credential|bank|card number|otp)", text):
        findings.append("asks about credentials or payment details")

    if not findings:
        return "No link, attachment or wording indicators found."
    return "; ".join(findings)


def check_identity(email_file: str) -> str:
    """Check who the sender claims to be against who actually sent it.

    Looks for display name spoofing, a Reply-To that points elsewhere, an
    executive or internal role writing from a free mail provider, and requests
    for money or data. These are the indicators of business email compromise,
    which check_links and check_sender cannot see because that attack carries
    no link, no attachment and no lookalike domain.

    Arguments:
        email_file: the file name, for example 009.eml
    """
    path = _find(email_file)
    if not path:
        return f"{email_file} not found."
    e = _parse(path)
    allow, _ = _lists()
    findings = []

    display = (e["display_name"] or "").lower()
    domain = e["domain"]

    # 1. A claimed role or internal identity sent from outside the organisation.
    #    The role is checked in the display name AND in the body, because a
    #    signature block is where it usually sits, and because Python's email
    #    parser strips "(CEO)" from a From header as an RFC 5322 comment.
    roles = ("ceo", "cfo", "coo", "chief executive", "chief financial", "chief",
             "director", "president", "chairman", "head of", "general manager")
    signature = (e["body"] or "")[-300:].lower()    # last lines, where signatures live
    claims_authority = any(r in display for r in roles) or any(r in signature for r in roles)

    if domain in FREEMAIL and (claims_authority or display):
        who = "an executive" if claims_authority else "a named person"
        findings.append(
            f"the sender presents as {who} ('{e['display_name'] or 'unnamed'}') but writes "
            f"from a free mail account at {domain}")

    # 2. The display name names a trusted domain the address does not belong to.
    for trusted in allow:
        label = trusted.split(".")[0]
        if label and label in display.replace(" ", "") and domain != trusted:
            findings.append(
                f"display name refers to {trusted} but the message was sent from {domain}")
            break

    # 3. Replies would go somewhere other than the sender.
    if e["reply_to"] and e["reply_to"].lower() != e["address"].lower():
        reply_domain = e["reply_to"].split("@")[-1].lower()
        severity = "different domain" if reply_domain != domain else "different address"
        findings.append(
            f"Reply-To points to {e['reply_to']} rather than the sender {e['address']}, "
            f"a {severity}")

    # 4. What is being asked for. The ask is what makes BEC worth running.
    text = (e["subject"] + " " + e["body"]).lower()
    asks = [label for label, patterns in FINANCIAL_ASKS.items()
            if any(pattern in text for pattern in patterns)]
    if asks:
        findings.append("the email asks for: " + ", ".join(asks))

    # 5. Pressure plus secrecy. Either alone is weak; together they are the shape.
    pressure = any(w in text for w in ("urgent", "immediately", "right away", "asap", "today", "before close"))
    secrecy = any(w in text for w in ("do not discuss", "keep this between", "confidential",
                                      "don't tell", "do not tell", "in a meeting", "cannot talk",
                                      "unreachable", "handle this discreetly"))
    if pressure and secrecy:
        findings.append("combines time pressure with a request for secrecy or an excuse "
                        "for being unreachable, which blocks verification")
    elif pressure and asks:
        findings.append("time pressure attached to a financial or data request")

    if not findings:
        return ("No identity or request indicators found: the display name matches the "
                "sending address, replies go to the sender, and nothing financial is requested.")
    return "; ".join(findings)


def check_history(sender_domain: str) -> str:
    """Check whether this sender domain has appeared in earlier tickets.

    Arguments:
        sender_domain: the domain to look up, for example paypa1-secure.com
    """
    _ensure()
    rows = list(csv.DictReader(open(TICKETS, encoding="utf-8")))
    hits = [r for r in rows if sender_domain.lower() in r["sender"].lower()]
    if not hits:
        return f"No earlier tickets for {sender_domain}."
    verdicts = ", ".join(sorted({h["verdict"] for h in hits}))
    return f"{len(hits)} earlier tickets for {sender_domain}, verdicts: {verdicts}."


def generate_report() -> str:
    """Summarise the shift: counts by verdict and severity, and the most common indicators."""
    _ensure()
    rows = list(csv.DictReader(open(TICKETS, encoding="utf-8")))
    if not rows:
        return "No tickets have been opened yet."

    by_verdict, by_severity = {}, {}
    for r in rows:
        by_verdict[r["verdict"]] = by_verdict.get(r["verdict"], 0) + 1
        by_severity[r["severity"]] = by_severity.get(r["severity"], 0) + 1

    lines = [
        f"Triage report, {datetime.now().strftime('%Y-%m-%d %H:%M')}",
        f"Tickets: {len(rows)}",
        "By verdict: " + ", ".join(f"{k} {v}" for k, v in by_verdict.items()),
        "By severity: " + ", ".join(f"{k} {v}" for k, v in by_severity.items()),
        f"Quarantined files: {len(os.listdir(QUARANTINE))}, cleared: {len(os.listdir(CLEARED))}",
    ]
    report = "\n".join(lines)
    with open(os.path.join(WORKSPACE, "report.txt"), "w", encoding="utf-8") as f:
        f.write(report)
    return report


# ---------------------------------------------------------------------------
# Action tools
# ---------------------------------------------------------------------------
def quarantine_email(email_file: str, reason: str) -> str:
    """Move an email out of the inbox into quarantine. Nothing is deleted.

    Arguments:
        email_file: the file name, for example 001.eml
        reason: short reason, for example lookalike domain and shortened link
    """
    path = os.path.join(INBOX, os.path.basename(email_file))
    if not os.path.exists(path):
        return f"{email_file} is not in the inbox."
    shutil.move(path, os.path.join(QUARANTINE, os.path.basename(email_file)))
    _log("quarantine", f"{email_file}: {reason}")
    return f"{email_file} moved to quarantine. Reason: {reason}"


def clear_email(email_file: str, reason: str) -> str:
    """Move an email out of the inbox into the cleared folder.

    Arguments:
        email_file: the file name, for example 003.eml
        reason: short reason, for example known sender and no indicators
    """
    path = os.path.join(INBOX, os.path.basename(email_file))
    if not os.path.exists(path):
        return f"{email_file} is not in the inbox."
    shutil.move(path, os.path.join(CLEARED, os.path.basename(email_file)))
    _log("clear", f"{email_file}: {reason}")
    return f"{email_file} moved to cleared. Reason: {reason}"


def open_ticket(email_file: str, verdict: str, severity: str, indicators: str) -> str:
    """Open a ticket for a triaged email and return the ticket ID. The SLA date is set from the severity.

    Arguments:
        email_file: the file name, for example 001.eml
        verdict: Phishing, Suspicious or Legitimate
        severity: High, Medium or Low
        indicators: the signs found, separated by semicolons
    """
    verdicts = ["Phishing", "Suspicious", "Legitimate"]
    severities = ["High", "Medium", "Low"]
    verdict = next((v for v in verdicts if v.lower() == verdict.lower().strip()), None)
    severity = next((s for s in severities if s.lower() == severity.lower().strip()), None)
    if not verdict:
        return f"Error: verdict must be one of {', '.join(verdicts)}."
    if not severity:
        return f"Error: severity must be one of {', '.join(severities)}."

    path = _find(email_file)
    e = _parse(path) if path else {"address": "unknown", "subject": ""}

    _ensure()
    rows = list(csv.DictReader(open(TICKETS, encoding="utf-8")))
    ticket_id = f"TKT-{len(rows) + 1:03d}"
    now = datetime.now()
    due = now + timedelta(hours=SLA_HOURS[severity])

    row = {
        "ticket_id": ticket_id, "email_file": os.path.basename(email_file),
        "sender": e["address"], "subject": e["subject"], "verdict": verdict,
        "severity": severity, "indicators": indicators,
        "opened_at": now.strftime("%Y-%m-%d %H:%M"),
        "sla_due": due.strftime("%Y-%m-%d %H:%M"), "status": "Open",
    }
    with open(TICKETS, "a", newline="", encoding="utf-8") as f:
        csv.DictWriter(f, fieldnames=TICKET_FIELDS).writerow(row)

    _log("ticket", f"{ticket_id} {verdict} {severity} {email_file}")

    # The verdict is final at this point, so the case goes into long-term
    # memory here rather than leaving it to the model to remember to remember.
    learned = ""
    if MEMORY is not None:
        domain = e.get("domain") or (e["address"].split("@")[-1].lower() if e.get("address") else "")
        MEMORY.remember(
            domain=domain, subject=e.get("subject", ""), indicators=indicators,
            verdict=verdict, email_file=os.path.basename(email_file),
        )
        learned = f" Case stored in long-term memory ({len(MEMORY.cases)} total)."

    return (f"{ticket_id} opened. Verdict {verdict}, severity {severity}, "
            f"response due {row['sla_due']} ({SLA_HOURS[severity]} hours).{learned}")


def draft_user_warning(ticket_id: str, recipient: str) -> str:
    """Write a warning notice to the user who reported the email. The draft is saved as a file and never sent.

    Arguments:
        ticket_id: the ticket, for example TKT-001
        recipient: the email address of the person who reported it
    """
    _ensure()
    rows = list(csv.DictReader(open(TICKETS, encoding="utf-8")))
    ticket = next((r for r in rows if r["ticket_id"].upper() == ticket_id.upper()), None)
    if not ticket:
        return f"{ticket_id} not found."

    body = f"""To: {recipient}
Subject: Result of your reported email ({ticket['ticket_id']})

Hello,

Thank you for reporting the email with the subject "{ticket['subject']}".

Result: {ticket['verdict']} ({ticket['severity']} severity)
Sender: {ticket['sender']}
What we found: {ticket['indicators']}

The message has been removed from your inbox. Please do not open any link or attachment
in it, and if you already entered your password anywhere from that email, change it now
and contact the IT service desk.

Information Security
"""
    path = os.path.join(DRAFTS, f"{ticket['ticket_id']}.txt")
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    _log("draft", f"{ticket_id} to {recipient}")
    return f"Draft saved to {path}. It has not been sent."


def block_sender(domain: str) -> str:
    """Add a sender domain to the blocklist so future emails from it are treated as malicious.

    Arguments:
        domain: the domain to block, for example paypa1-secure.com
    """
    _ensure()
    domain = domain.lower().strip().lstrip("@")
    allow, block = _lists()
    if domain in allow:
        return f"Refused: {domain} is on the allowlist. Remove it from there first."
    if domain in block:
        return f"{domain} is already blocked."
    with open(BLOCKLIST, "a", encoding="utf-8") as f:
        f.write(domain + "\n")
    _log("block", domain)
    return f"{domain} added to the blocklist."


# ---------------------------------------------------------------------------
# Reasoning tool (Module 3)
# ---------------------------------------------------------------------------
# run_phishguard.py attaches a ReasoningEngine here before the agent starts.
# The tool stays a plain function so its schema is generated like any other.
REASONER = None
REASONING_LOG = os.path.join(WORKSPACE, "reasoning_log.txt")

# ---------------------------------------------------------------------------
# Long-term memory (Module 4)
# ---------------------------------------------------------------------------
# run_phishguard.py attaches a CaseMemory here. It lives outside the workspace
# folder so a --reset clears the inbox and tickets but keeps what the agent
# has learned, which is the whole point of long-term memory.
MEMORY = None
CASE_MEMORY_PATH = "case_memory.json"


def recall_similar_cases(email_file: str) -> str:
    """Look up past emails similar to this one and what they were judged to be.

    Searches the agent's long-term memory of decided cases. Call this before
    decide_verdict so earlier campaigns inform the decision.

    Arguments:
        email_file: the file name, for example 001.eml
    """
    path = _find(email_file)
    if not path:
        return f"{email_file} not found."
    if MEMORY is None:
        return "Long-term memory is not attached."

    e = _parse(path)
    query = (f"{e['subject']} {e['domain']} {check_sender(email_file)} "
             f"{check_links(email_file)} {check_identity(email_file)}")
    similar = MEMORY.recall(query)
    record = MEMORY.domain_record(e["domain"])

    parts = [MEMORY.describe(similar)]
    if record:
        verdicts = ", ".join(f"{v} {n}" for v, n in record["verdicts"].items())
        parts.append(f"This exact domain has been seen {record['times_seen']} time(s) before: {verdicts}.")
    return "\n".join(parts)


def memory_stats() -> str:
    """Report what the agent has learned so far: how many cases, which domains, how retrieval works."""
    if MEMORY is None:
        return "Long-term memory is not attached."
    s = MEMORY.stats()
    verdicts = ", ".join(f"{v} {n}" for v, n in s["verdicts"].items()) or "none"
    return (f"Long-term memory holds {s['cases']} cases across {s['domains']} domains. "
            f"Verdicts: {verdicts}. Retrieval by {s['retrieval']}.")


def decide_verdict(email_file: str) -> str:
    """Decide the verdict for an email by reasoning over the indicators already gathered.

    Runs Chain-of-Thought several times, takes the majority verdict, checks it against
    a verifier, and reflects once if the verifier disagrees. Call this after check_sender
    and check_links, and use the verdict and severity it returns in open_ticket.

    Arguments:
        email_file: the file name, for example 001.eml
    """
    path = _find(email_file)
    if not path:
        return f"{email_file} not found."
    if REASONER is None:
        return "The reasoning engine is not attached. Decide from the indicators yourself."

    e = _parse(path)

    # Long-term memory becomes part of the evidence, so the reasoning step
    # judges this email alongside what similar emails turned out to be.
    precedent = ""
    if MEMORY is not None:
        query = (f"{e['subject']} {e['domain']} {check_sender(email_file)} "
                 f"{check_links(email_file)} {check_identity(email_file)}")
        similar = MEMORY.recall(query)
        record = MEMORY.domain_record(e["domain"])
        lines = []
        if similar:
            lines.append("Similar emails triaged before:\n" + MEMORY.describe(similar))
        if record:
            verdicts = ", ".join(f"{v} {n}" for v, n in record["verdicts"].items())
            lines.append(f"This exact domain was seen {record['times_seen']} time(s) before: {verdicts}.")
            if record["verdicts"].get("Phishing"):
                lines.append("Note: previously confirmed phishing from this domain.")
        precedent = "\n".join(lines) or "No similar email has been triaged before."

    evidence = (
        f"Email: {e['file']}\n"
        f"From: {e['from']}\n"
        f"Subject: {e['subject']}\n"
        f"Body (first 600 characters): {e['body'][:600]}\n\n"
        f"Sender check: {check_sender(email_file)}\n"
        f"Link and wording check: {check_links(email_file)}\n"
        f"Identity and request check: {check_identity(email_file)}\n"
        f"Sender history: {check_history(e['domain'])}"
    )
    if precedent:
        evidence += f"\n\nLong-term memory:\n{precedent}"

    d = REASONER.decide(evidence)
    _log("decide", f"{email_file}: {d.verdict} confidence {d.confidence} votes {d.votes}")

    lines = [
        f"Verdict {d.verdict}, severity {d.severity}.",
        f"Indicators: {d.indicators}",
        f"Reasoning: {d.reasoning}",
        f"Self-consistency: {d.votes} over {d.samples} samples, confidence {d.confidence}.",
        f"Verifier: {d.verifier_note}" + (" Reflection was used." if d.reflected else ""),
    ]
    # Record the outcome so escalate_to_senior knows what tier 1 concluded
    # without the model having to restate it correctly.
    LAST_DECISION[os.path.basename(email_file)] = {
        "verdict": d.verdict, "confidence": d.confidence,
        "indicators": d.indicators, "verifier": d.verifier_note,
    }

    # Two triggers for escalation, and both mean the same thing: this agent is
    # not the right one to settle it. Low confidence is the samples disagreeing.
    # A verifier objection is the rules disagreeing with the vote.
    needs_senior = d.confidence < 0.6 or (d.verifier_note and "agrees" not in d.verifier_note)
    if d.confidence < 0.6:
        lines.append("Confidence is low, so treat this as Suspicious and leave it for a human to confirm.")
    if needs_senior and SENIOR is not None:
        lines.append("This case is uncertain. Call escalate_to_senior for a second opinion "
                     "before you act on it.")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Planning and escalation (Module 6)
# ---------------------------------------------------------------------------
# Set by run_phishguard.py. SENIOR is the second agent; LAST_DECISION carries
# tier 1's conclusion across to it.
SENIOR = None
LAST_DECISION: dict[str, dict] = {}

# What a quick scan is worth. These are not verdicts, they are a sort order:
# enough signal to decide what to open first, from facts that cost no model call.
PRIORITY_WEIGHTS = {
    "lookalike": 5, "resembles the trusted domain": 5, "blocklist": 5,
    "raw ip": 4, "risky attachment": 4, "free mail account": 4,
    "reply-to points to": 4, "previously confirmed phishing": 5,
    "asks for:": 3, "request for secrecy": 3, "shortened link": 2,
    "digits inside the domain": 2, "unusual domain structure": 2,
    "unencrypted http": 1, "urgency": 1, "time pressure": 1,
    "unknown sender": 1,
}


def plan_queue() -> str:
    """Survey every email waiting and return an ordered plan, worst first.

    Runs the cheap deterministic checks on each email, scores the indicators,
    and returns the order to work in with a reason for each position. Call this
    before reading or acting on any individual email.

    The scores are a sort order, not verdicts. Deciding an email still takes the
    full checks and decide_verdict.
    """
    _ensure()
    files = sorted(f for f in os.listdir(INBOX) if f.endswith((".eml", ".txt")))
    if not files:
        return "The inbox is empty, nothing to plan."

    scored = []
    for name in files:
        # Three cheap checks, no model call. Their text is scanned for the
        # indicator phrases above, which is why those phrases are stable wording.
        evidence = " ".join([
            check_sender(name), check_links(name), check_identity(name),
        ]).lower()

        score, hits = 0, []
        for phrase, weight in PRIORITY_WEIGHTS.items():
            if phrase in evidence:
                score += weight
                hits.append(phrase)

        # A domain already confirmed as phishing outranks anything measured here.
        if MEMORY is not None:
            path = _find(name)
            if path:
                record = MEMORY.domain_record(_parse(path)["domain"])
                if record and record["verdicts"].get("Phishing"):
                    score += 5
                    hits.append("domain previously confirmed phishing")

        scored.append((score, name, hits))

    scored.sort(key=lambda row: (-row[0], row[1]))

    lines = [f"Triage plan for {len(files)} emails, highest risk first.", ""]
    for position, (score, name, hits) in enumerate(scored, 1):
        band = "high" if score >= 8 else "medium" if score >= 3 else "low"
        reason = ", ".join(hits[:4]) if hits else "no indicators found in the quick scan"
        lines.append(f"{position}. {name}  (risk {band}, score {score}): {reason}")

    lines += [
        "",
        "Work this order. If the run is cut short, the dangerous mail is already handled.",
        "These scores order the work. They do not decide it: run the full checks on each.",
    ]
    plan = "\n".join(lines)
    _log("plan", f"{len(files)} emails ordered, top: {scored[0][1]} (score {scored[0][0]})")
    with open(os.path.join(WORKSPACE, "triage_plan.txt"), "w", encoding="utf-8") as f:
        f.write(plan)
    return plan


def escalate_to_senior(email_file: str, reason: str) -> str:
    """Ask a senior analyst agent for a second opinion on an uncertain email.

    Use this when decide_verdict reports low confidence or a verifier objection.
    The senior analyst re-examines the email independently with more reasoning
    samples. It can only advise: it has no tools that change anything, so you
    still carry out the action yourself.

    Arguments:
        email_file: the file name, for example 003.eml
        reason: why you are escalating, for example samples split, confidence 0.33
    """
    if SENIOR is None:
        return "No senior analyst is available in this run. Decide it yourself, and if you remain uncertain treat it as Suspicious for a human to confirm."

    path = _find(email_file)
    if not path:
        return f"{email_file} not found."

    prior = LAST_DECISION.get(os.path.basename(email_file), {})
    _log("escalate", f"{email_file}: {reason}")
    print(f"  ESCALATING {email_file} to the senior analyst: {reason}")

    opinion = SENIOR.review(
        email_file=email_file,
        tier1_verdict=prior.get("verdict", "undecided"),
        tier1_confidence=prior.get("confidence", 0.0),
        tier1_indicators=prior.get("indicators", "none recorded"),
        reason=reason,
    )
    return (f"Senior analyst opinion on {email_file}:\n{opinion}\n\n"
            f"Act on this. If it disagrees with your verdict, use the senior verdict "
            f"and record both in the ticket indicators.")


ALL_TOOLS = [
    plan_queue, list_queue, read_email, check_sender, check_links, check_identity,
    check_history, recall_similar_cases, decide_verdict, escalate_to_senior,
    quarantine_email, clear_email, open_ticket, draft_user_warning, block_sender,
    generate_report, memory_stats,
]

# What the senior analyst is allowed to use: the checks and the reasoning, and
# nothing that changes state. It advises, the triage agent acts.
READ_ONLY_TOOLS = [
    read_email, check_sender, check_links, check_identity, check_history,
    recall_similar_cases, decide_verdict,
]
WRITE_TOOLS = ["quarantine_email", "clear_email", "open_ticket", "draft_user_warning", "block_sender"]

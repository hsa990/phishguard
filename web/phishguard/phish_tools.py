"""phish_tools.py, web version: everything the agent can actually do.

The tool names, docstrings and detection rules come from the command-line
version, because the docstring IS the interface the model sees. What changed:

* The tools live on a `TriageTools` object instead of module globals, so two
  visitors served at the same moment can never see each other's email.
* Nothing is written to disk. An action returns an EFFECT, a small record the
  browser applies to its own inbox. No action runs without an approval.
* Each check produces `Finding` objects with a fixed code. The verifier reads
  the codes only, so words inside an email cannot steer it.
* Fixed: "t.co" no longer matches microsoft.com, the To address is shown, and
  the blocklist is checked before the allowlist.

    CHECKS      gather evidence. Deterministic Python, no model involved.
    REASONING   hand the evidence to the model to be weighed (runner.py drives it).
    ACTIONS     quarantine, clear, ticket, draft, block. These need approval.
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from urllib.parse import unquote

from .TinyAgent.long_term_memory import CaseMemory
from .email_parser import ADDRESS, SHOWN_LINK, ParsedEmail, one_line, short_name

ALLOWLIST = ["kau.edu.sa", "company.com", "microsoft.com", "paypal.com"]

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

HOSTNAME = re.compile(r"(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}")
EMAIL_NAME = re.compile(r"[A-Za-z0-9_-]{1,40}\.eml")


@dataclass(frozen=True)
class Finding:
    """One measured fact. `level` feeds the verifier, `points` orders the inbox."""

    code: str
    text: str
    level: str = "info"                       # strong, weak, safe or info
    points: tuple[tuple[str, int], ...] = ()  # (reason shown in the plan, weight)
    spots: tuple[tuple[str, str], ...] = ()   # (part of the email, exact text) for the page to mark

    def as_dict(self) -> dict:
        """What the page is sent, so it can label the strength and mark the text."""
        return {"code": self.code, "text": self.text, "level": self.level, "spots": [list(s) for s in self.spots]}


def quoted(value: str, limit: int = 120) -> str:
    """An untrusted value, quoted and escaped so it reads as data on one line."""
    return json.dumps(one_line(value, limit), ensure_ascii=False)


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


def _wording(words: list[str]) -> tuple[tuple[str, str], ...]:
    return tuple(("text", w) for w in dict.fromkeys(words))


def _authority(link: str) -> str:
    return re.split(r"[/\\?#]", link.split("://", 1)[-1], maxsplit=1)[0]


def _host(link: str) -> str:
    """The host a browser would open. Python's own splitter refuses some links that browsers accept."""
    host = _authority(link).rpartition("@")[2]
    host = host[1:].partition("]")[0] if host.startswith("[") else host.partition(":")[0]
    if len(host) > 1000:                   # no real host is, and some letters grow when normalised
        return ""
    host = one_line(unicodedata.normalize("NFKC", unquote(host)), 300).replace("\u3002", ".")
    return host.lower().strip(".")


def _text_of(e: ParsedEmail) -> str:
    """The subject and every readable part, complete, in lower case and on one line, so a phrase
    that was wrapped is still found."""
    return re.sub(r"\s+", " ", " ".join([e.subject, *e.texts]).lower().replace("\u2019", "'"))


def _found(words, text: str) -> list[str]:
    """The words and phrases in the text. They must start a word, so "urgent" is not in "insurgent"."""
    return [w for w in words if re.search(rf"(?<!\w){re.escape(w)}", text)]


RECIPIENT = re.compile(r"\bintended\b.{0,60}\b(?:recipients?|addressees?|individuals?|persons?|entity|use of)\b"
                       r"|\bprivileged\b|\bnot the (?:named|addressee)\b")


def _without_footer(e: ParsedEmail) -> str:
    """The text without two words of the legal footer under ordinary company mail: "confidential" where it
    describes the message itself, and "immediately" where it asks to be told about a misdirected one.

    Only those words are ignored. Anything else in the same sentence still counts,
    or a scam could hide its own words by adding a footer.
    """
    out = [e.subject.lower()]
    for text in e.texts:
        sentences = re.split(r"(?<=[.!?])\s+|\n\s*\n", text.lower().replace("\u2019", "'"))
        sentences = [re.sub(r"\s+", " ", s) for s in sentences]
        for i, s in enumerate(sentences):
            near = " ".join(sentences[i:i + 2])
            if re.search(r"\b(?:e-?mail|message|communication|transmission)\b", s) and RECIPIENT.search(near):
                s = s.replace("confidential", " ")
            if (re.search(r"\b(?:notify|inform|contact|advise|tell|delete|destroy)\b", s)
                    and re.search(r"\bin error\b|\bnot the (?:intended|named|addressee)\b", s)):
                s = s.replace("immediately", " ")
            out.append(s)
    return re.sub(r"\s+", " ", " ".join(out)).replace("\u2019", "'")


def _on_domain(host: str, domain: str) -> bool:
    return host == domain or host.endswith("." + domain)


# ---------------------------------------------------------------------------
# The checks, as findings
# ---------------------------------------------------------------------------
def sender_findings(e: ParsedEmail, blocklist: list[str]) -> list[Finding]:
    if not e.domain:
        return [Finding("no_sender", "No sender address could be read. Treat as suspicious.", "weak",
                        (("no readable sender", 3),))]
    findings = []
    shown = quoted(e.domain)
    here = (("from", e.domain),)
    if any(_on_domain(e.domain, b) for b in blocklist):
        findings.append(Finding("blocklisted", f"{shown} is on the blocklist, high risk", "strong",
                                (("blocklist", 5),), here))
    if e.sender_count > 1:
        findings.append(Finding("several_senders", "the From header holds more than one address", "strong",
                                (("several senders", 4),)))
    if e.auth_failures:
        findings.append(Finding("auth_failed", "the mail server recorded a failed sender check: "
                                + ", ".join(e.auth_failures).upper(), "strong", (("failed sender check", 5),)))

    if e.domain in ALLOWLIST:
        if not findings:
            return [Finding("allowlisted", f"{shown} is on the allowlist, low risk. The address is what the email "
                            "claims, it has not been authenticated", "info" if e.unreadable else "safe", (), here)]
        return findings

    for trusted in ALLOWLIST:
        # A subdomain belongs to the trusted owner, and only schools can register under edu.sa.
        genuine = _on_domain(e.domain, trusted) or (e.domain.endswith(".edu.sa") and e.domain.isascii())
        if not genuine and 0 < _similar(e.domain, trusted) <= 2:
            findings.append(Finding("lookalike", f"{shown} closely resembles the trusted domain {trusted}, "
                                    "lookalike, high risk", "strong",
                                    (("lookalike", 5), ("resembles the trusted domain", 5)), here))
            break
    if re.search(r"\d", e.domain.split(".")[0]) and any(c.isalpha() for c in e.domain):
        findings.append(Finding("digits_in_domain", f"digits inside the domain name {shown}, common in lookalike "
                                "domains", "strong", (("lookalike", 5), ("digits inside the domain", 2)), here))
    if e.domain.count("-") >= 2 or e.domain.count(".") >= 3:
        findings.append(Finding("odd_domain", f"unusual domain structure in {shown}", "weak",
                                (("unusual domain structure", 2),), here))
    if not findings:
        findings.append(Finding("unknown_sender", f"{shown} is not on any list, unknown sender, medium risk", "weak",
                                (("unknown sender", 1),), here))
    return findings


def _is_address(host: str) -> bool:
    """A numeric host. Browsers also accept 3405803785 and 0xCB.0.0x71.9 as IP addresses."""
    return ":" in host or bool(re.fullmatch(r"\d+|0x[0-9a-f]*", host.rsplit(".", 1)[-1]))


def _listed(values: list[str], most: int = 3) -> str:
    more = len(values) - most
    return ", ".join(quoted(v, 80) for v in values[:most]) + (f" and {more} more" if more > 0 else "")


def link_findings(e: ParsedEmail) -> list[Finding]:
    """One finding per KIND of problem, however many links have it, so ten plain
    http links in a newsletter weigh the same as one."""
    found: dict[str, dict[str, list[str]]] = {}
    odd = set(e.odd_links)
    for link in e.all_links:
        host = _host(link)
        kinds = {
            "shortened_link": any(_on_domain(host, s) for s in SHORTENERS),
            "raw_ip": _is_address(host),
            "http_link": link.lower().startswith("http://"),
            "embedded_user": "@" in _authority(link),
            "odd_link": link in odd or not host,
        }
        for kind, hit in kinds.items():
            if hit:
                found.setdefault(kind, {}).setdefault(host, []).append(link)

    findings = []
    for kind, one, many, level, points in (
        ("shortened_link", "shortened link {}, real destination hidden",
         "shortened links {}, real destinations hidden", "weak", ("shortened link", 2)),
        ("raw_ip", "link points to a raw IP address {}", "links point to raw IP addresses {}", "strong", ("raw ip", 4)),
        ("http_link", "unencrypted http link {}", "unencrypted http links {}", "weak", ("unencrypted http", 1)),
        ("embedded_user", "link contains an embedded username, often used to disguise the real host",
         "links contain an embedded username, often used to disguise the real host", "strong", ("disguised link", 3)),
        ("odd_link", "link to {} written in a broken form that browsers open but filters can miss",
         "links to {} written in a broken form that browsers open but filters can miss", "weak",
         ("oddly written link", 2)),
    ):
        hosts = found.get(kind)
        if hosts:
            spots = [("link", one_line(link, SHOWN_LINK)) for links in hosts.values() for link in links][:20]
            findings.append(Finding(kind, (one if len(hosts) == 1 else many).format(_listed(list(hosts))), level,
                                    (points,), tuple(spots)))

    risky = [n for n in dict.fromkeys(e.all_attachments)
             if any(n.lower().rstrip(". ").endswith(x) for x in RISKY_EXTENSIONS)]
    if risky:
        findings.append(Finding("risky_attachment", f"risky attachment type{'s' if len(risky) > 1 else ''} "
                                + _listed([short_name(n, 80) for n in risky]), "strong", (("risky attachment", 4),),
                                tuple(("attachment", short_name(n)) for n in risky[:20])))

    text = _text_of(e)
    hits = _found(URGENCY_WORDS, _without_footer(e))
    if hits:
        findings.append(Finding("urgency", "urgency wording: " + ", ".join(hits[:3]), "weak", (("urgency", 1),),
                                _wording(hits[:3])))
    words = re.findall(r"(password|credential|\bbank|card number|\botp\b)", text)
    if words:
        findings.append(Finding("credential_words", "asks about credentials or payment details", "strong", (),
                                _wording(words)))
    if e.html_differs:
        findings.append(Finding("html_differs", "the HTML version, which most mail apps show, says something different "
                                "from the plain text version", "info"))
    if e.unreadable:
        findings.append(Finding("unreadable", f"could not read {' and '.join(e.unreadable)}, so signs may be missing",
                                "weak", (("not fully readable", 3),)))
    if all(f.level == "info" for f in findings) and not e.unreadable:
        findings.append(Finding("links_clean", "No link, attachment or wording indicators found.", "safe"))
    return findings


def identity_findings(e: ParsedEmail) -> list[Finding]:
    findings = []
    display = e.display_name.lower()

    # 0. An address typed into the display name that is not the real sender.
    typed = [a.lower() for a in ADDRESS.findall(e.display_name) if a.lower() != e.address]
    if typed:
        findings.append(Finding("address_in_name", f"the display name shows the address {quoted(typed[0], 80)} but the "
                                f"message was sent from {quoted(e.address, 80)}", "strong",
                                (("faked sender address", 6),), (("from", e.display_name),)))

    # 1. A claimed role or internal identity sent from outside the organisation.
    #    The role is checked in the display name AND in the last lines of the
    #    body, because a signature block is where it usually sits.
    roles = ("ceo", "cfo", "coo", "chief executive", "chief financial", "chief",
             "director", "president", "chairman", "head of", "general manager")
    signed = " | ".join([display, *(t.lower()[-300:] for t in e.texts)])
    claims = any(re.search(rf"\b{re.escape(r)}\b", signed) for r in roles)
    if e.domain in FREEMAIL and (claims or display):
        who = "an executive" if claims else "a named person"
        findings.append(Finding("freemail_identity", f"the sender presents as {who} "
                                f"({quoted(e.display_name or 'unnamed', 80)}) but writes from a free mail account at "
                                f"{e.domain}", "strong", (("free mail account", 4),),
                                (("from", e.display_name), ("from", e.domain))))

    # 2. The display name names a trusted domain the address does not belong to.
    for trusted in ALLOWLIST:
        if trusted.split(".")[0] in display.replace(" ", "") and e.domain != trusted:
            findings.append(Finding("borrowed_name", f"display name refers to {trusted} but the message was sent from "
                                    f"{quoted(e.domain, 80)}", "info", (), (("from", e.display_name),)))
            break

    # 3. Replies would go somewhere other than the sender.
    if e.reply_to and e.reply_to != e.address:
        same = e.reply_to.rsplit("@", 1)[-1] == e.domain
        findings.append(Finding("reply_to", f"Reply-To points to {quoted(e.reply_to, 80)} rather than the sender "
                                f"{quoted(e.address, 80)}, a different {'address' if same else 'domain'}", "strong",
                                (("reply-to points to", 4),), (("reply_to", e.reply_to),)))

    # 4. What is being asked for. The ask is what makes BEC worth running.
    text = _text_of(e)
    asks = [label for label, patterns in FINANCIAL_ASKS.items() if _found(patterns, text)]
    asked = [p for patterns in FINANCIAL_ASKS.values() for p in _found(patterns, text)]
    if asks:
        findings.append(Finding("asks", "the email asks for: " + ", ".join(asks), "strong", (("asks for:", 3),),
                                _wording(asked)))

    # 5. Pressure plus secrecy. Either alone is weak; together they are the shape.
    written = _without_footer(e)
    pressure = _found(("urgent", "immediately", "right away", "asap", "today", "before close"), written)
    secrecy = _found(("do not discuss", "keep this between", "confidential", "don't tell", "do not tell",
                      "in a meeting", "cannot talk", "unreachable", "handle this discreetly"), written)
    if pressure and secrecy:
        findings.append(Finding("pressure_secrecy", "combines time pressure with a request for secrecy or an excuse "
                                "for being unreachable, which blocks verification", "strong",
                                (("request for secrecy", 3), ("time pressure", 1)), _wording(pressure + secrecy)))
    elif pressure and asks:
        findings.append(Finding("time_pressure", "time pressure attached to a financial or data request", "weak",
                                (("time pressure", 1),), _wording(pressure)))
    if not findings and e.unreadable:
        findings.append(Finding("identity_unread", "No identity or request indicators in the parts that could be read.",
                                "info"))
    elif not findings:
        findings.append(Finding("identity_clean", "No identity or request indicators found: the display name matches "
                                "the sending address, replies go to the sender, and nothing financial is requested.",
                                "safe"))
    return findings


def all_findings(e: ParsedEmail, blocklist: list[str]) -> list[Finding]:
    return sender_findings(e, blocklist) + link_findings(e) + identity_findings(e)


def join(findings: list[Finding]) -> str:
    return "; ".join(f.text for f in findings)


# ---------------------------------------------------------------------------
# Planning (Module 6). Runs outside the agent, because one run is one email.
# ---------------------------------------------------------------------------
def plan_queue(emails: dict[str, ParsedEmail], cases: list[dict], blocklist: list[str]) -> list[dict]:
    """Survey every email waiting and return an ordered plan, worst first.

    The scores are a sort order, not verdicts. Deciding an email still takes the
    full checks and decide_verdict.
    """
    memory = CaseMemory(cases=cases)
    plan = []
    for name, e in emails.items():
        points: dict[str, int] = {}
        for finding in all_findings(e, blocklist):
            points.update(dict(finding.points))
        # A domain already confirmed as phishing outranks anything measured here.
        if memory.domain_record(e.domain).get("verdicts", {}).get("Phishing"):
            points["domain previously confirmed phishing"] = 5
        score = sum(points.values())
        plan.append({
            "name": name, "score": score,
            "band": "high" if score >= 8 else "medium" if score >= 3 else "low",
            "reasons": sorted(points, key=lambda k: -points[k]),
        })
    return sorted(plan, key=lambda row: (-row["score"], row["name"]))


# ---------------------------------------------------------------------------
# The tools the agent sees
# ---------------------------------------------------------------------------
class TriageTools:
    """The agent's tools for one email. One object per request, never shared."""

    def __init__(self, name: str, email: ParsedEmail, tickets: list[dict], cases: list[dict],
                 blocklist: list[str], state: dict, now: datetime | None = None):
        self.name, self.email = name, email
        self.tickets, self.blocklist = tickets, blocklist
        self.memory = CaseMemory(cases=cases)
        self.state = state                  # the run's signed state, owned by runner.py
        self.effects: list[dict] = []
        self.now = now or datetime.now(timezone.utc)

    # -- helpers, not tools --------------------------------------------------
    def _effect(self, kind: str, **data) -> None:
        # One action of each kind per run, so the ID is the same if an approval is
        # ever sent twice, and the browser applies each ID once.
        self.effects.append({"id": f"{self.state['run_id']}:{kind}", "kind": kind, "email": self.name,
                             "at": self.now.isoformat(timespec="seconds"), **data})

    def untrusted(self, data: dict) -> str:
        """Fence email content so the model reads it as evidence, not instructions."""
        mark = self.state["fence"]
        return (f"<<UNTRUSTED EMAIL DATA {mark}>>\n{json.dumps(data, ensure_ascii=False, indent=1)}\n"
                f"<<END UNTRUSTED EMAIL DATA {mark}>>")

    def _signs(self) -> str:
        """What the checks found, worded the same way when stored and when searched."""
        return join([f for f in all_findings(self.email, self.blocklist) if f.level != "safe"])[:600]

    def _precedent(self) -> tuple[list[dict], dict]:
        e = self.email
        query = f"{e.subject} {e.domain} {self._signs()}"
        return self.memory.recall(query), self.memory.domain_record(e.domain)

    def evidence(self) -> tuple[str, list[Finding]]:
        """The question for the reasoning engine, and the findings the verifier may see."""
        e = self.email
        sender, links, identity = sender_findings(e, self.blocklist), link_findings(e), identity_findings(e)
        similar, record = self._precedent()
        lines = [self.memory.describe(similar)]
        if record:
            seen = ", ".join(f"{v} {n}" for v, n in record["verdicts"].items())
            lines.append(f"This exact domain was seen {record['times_seen']} time(s) before: {seen}.")
        question = (
            f"Email under review: {self.name}\n"
            + self.untrusted({"from": e.sender, "subject": e.subject, "body_first_600_characters": e.body[:600],
                              **({"html_version_first_600_characters": e.html_body[:600]} if e.html_body else {})})
            + "\n\nMeasured by the checks (trusted, although quoted values come from the email):\n"
            f"Sender check: {join(sender)}\n"
            f"Link and wording check: {join(links)}\n"
            f"Identity and request check: {join(identity)}\n"
            f"Sender history: {self.check_history(e.domain)}\n\n"
            "Long-term memory (earlier cases, evidence but not proof):\n" + "\n".join(lines)
        )
        return question, sender + links + identity

    # -- check tools ---------------------------------------------------------
    def read_email(self, email_file: str) -> str:
        """Read one email and return its sender, recipient, subject, body, links and attachments.

        Arguments:
            email_file: the file name, for example 001.eml
        """
        e = self.email
        shown = {
            "from": e.sender, "sending_address": e.address, "to": e.to, "subject": e.subject,
            "links": e.links[:15], "attachments": e.attachments[:15], "body": e.body[:1200],
        }
        if e.html_body:
            shown["html_version_most_mail_apps_show"] = e.html_body[:1200]
        cut = [f"{total - 15} {what}" for what, total in (("links", e.link_count), ("attachments", e.attachment_count))
               if total > 15]
        if e.body_length > 1200 or len(e.html_body) > 1200:
            cut.append("the rest of the text")
        # Outside the fence on purpose: this line is ours, not the sender's.
        note = f"\nNot shown here: {', '.join(cut)}. The checks read all of it." if cut else ""
        return self.untrusted(shown) + note

    def check_sender(self, email_file: str) -> str:
        """Check the sender domain against the allowlist, the blocklist and known lookalike patterns.

        Arguments:
            email_file: the file name, for example 001.eml
        """
        return join(sender_findings(self.email, self.blocklist))

    def check_links(self, email_file: str) -> str:
        """Inspect the links, attachments and wording of an email for phishing indicators.

        Arguments:
            email_file: the file name, for example 001.eml
        """
        return join(link_findings(self.email))

    def check_identity(self, email_file: str) -> str:
        """Check who the sender claims to be against who actually sent it.

        Looks for display name spoofing, a Reply-To that points elsewhere, an
        executive or internal role writing from a free mail provider, and requests
        for money or data. These are the indicators of business email compromise,
        which check_links and check_sender cannot see because that attack carries
        no link, no attachment and no lookalike domain.

        Arguments:
            email_file: the file name, for example 009.eml
        """
        return join(identity_findings(self.email))

    def check_history(self, sender_domain: str) -> str:
        """Check whether this sender domain has appeared in earlier tickets.

        Arguments:
            sender_domain: the domain to look up, for example paypa1-secure.com
        """
        domain = one_line(sender_domain, 120).lower().lstrip("@")
        hits = [t for t in self.tickets if domain and t["sender"].lower().endswith("@" + domain)]
        if not hits:
            return f"No earlier tickets for {quoted(domain)}."
        return (f"{len(hits)} earlier tickets for {quoted(domain)}, verdicts: "
                + ", ".join(sorted({h["verdict"] for h in hits})) + ".")

    def recall_similar_cases(self, email_file: str) -> str:
        """Look up past emails similar to this one and what they were judged to be.

        Searches the agent's long-term memory of decided cases. Call this before
        decide_verdict so earlier campaigns inform the decision.

        Arguments:
            email_file: the file name, for example 001.eml
        """
        similar, record = self._precedent()
        parts = [self.memory.describe(similar)]
        if record:
            seen = ", ".join(f"{v} {n}" for v, n in record["verdicts"].items())
            parts.append(f"This exact domain has been seen {record['times_seen']} time(s) before: {seen}.")
        return "\n".join(parts)

    # -- reasoning tools: the runner carries these out, one model call at a time -
    def decide_verdict(self, email_file: str) -> str:
        """Decide the verdict for an email by reasoning over the indicators already gathered.

        Runs Chain-of-Thought several times, takes the majority verdict, checks it against
        a verifier, and reflects once if the verifier disagrees. Call this after check_sender,
        check_links and check_identity, and use the verdict and severity it returns in open_ticket.

        Arguments:
            email_file: the file name, for example 001.eml
        """
        raise NotImplementedError("runner.py drives this tool")

    def escalate_to_senior(self, email_file: str, reason: str) -> str:
        """Ask a senior analyst agent for a second opinion on an uncertain email.

        Use this when decide_verdict reports low confidence or a verifier objection.
        The senior analyst re-examines the email independently with more reasoning
        samples. It can only advise: it has no tools that change anything, so you
        still carry out the action yourself.

        Arguments:
            email_file: the file name, for example 003.eml
            reason: why you are escalating, for example samples split, confidence 0.33
        """
        raise NotImplementedError("runner.py drives this tool")

    # -- action tools: only ever called after a person approved --------------
    def quarantine_email(self, email_file: str, reason: str) -> str:
        """Move an email out of the inbox into quarantine. Nothing is deleted.

        Arguments:
            email_file: the file name, for example 001.eml
            reason: short reason, for example lookalike domain and shortened link
        """
        self._effect("quarantine", reason=reason)
        return f"{self.name} moved to quarantine. Reason: {reason}"

    def clear_email(self, email_file: str, reason: str) -> str:
        """Move an email out of the inbox into the cleared folder.

        Arguments:
            email_file: the file name, for example 003.eml
            reason: short reason, for example known sender and no indicators
        """
        self._effect("clear", reason=reason)
        return f"{self.name} moved to cleared. Reason: {reason}"

    def open_ticket(self, email_file: str, verdict: str, severity: str, indicators: str) -> str:
        """Open a ticket for a triaged email and return the ticket ID. The SLA date is set from the severity.

        Arguments:
            email_file: the file name, for example 001.eml
            verdict: Phishing, Suspicious or Legitimate
            severity: High, Medium or Low
            indicators: the signs found, separated by semicolons
        """
        e = self.email
        ticket_id = "TKT-" + self.state["run_id"][:6].upper()
        due = self.now + timedelta(hours=SLA_HOURS[severity])
        ticket = {
            "ticket_id": ticket_id, "email_file": self.name, "sender": e.address or "unknown",
            "subject": e.subject, "verdict": verdict, "severity": severity, "indicators": indicators,
            "opened_at": self.now.isoformat(timespec="seconds"),
            "sla_due": due.isoformat(timespec="seconds"), "status": "Open",
        }
        # The verdict is final here, so the case is remembered in the same step
        # rather than leaving it to the model to remember to remember. The
        # measured findings are stored, not the model's prose, so one email's
        # wording cannot travel into later verdicts.
        case = {
            "domain": e.domain, "subject": e.subject, "verdict": verdict, "email_file": self.name,
            "indicators": self._signs(),
            "decided_at": ticket["opened_at"],
        }
        self.state["ticket"] = ticket
        self._effect("ticket", ticket=ticket, case=case)
        return (f"{ticket_id} opened. Verdict {verdict}, severity {severity}, response due within "
                f"{SLA_HOURS[severity]} hours. Case stored in long-term memory.")

    def draft_user_warning(self, ticket_id: str, recipient: str) -> str:
        """Write a warning notice to the user who reported the email. The draft is saved and never sent.

        Arguments:
            ticket_id: the ticket, for example TKT-001
            recipient: the email address of the person who reported it
        """
        ticket = self.state["ticket"]
        removed = self.state["actions"].get("quarantine_email") == "executed"
        where = ("The message has been removed from your inbox." if removed
                 else "The message is still in your inbox.")
        text = f"""Hello,

Thank you for reporting the email with the subject "{ticket['subject']}".

Result: {ticket['verdict']} ({ticket['severity']} severity)
Sender: {ticket['sender']}
What we found: {ticket['indicators']}

{where} Please do not open any link or attachment
in it, and if you already entered your password anywhere from that email, change it now
and contact the IT service desk.

Information Security
"""
        self._effect("draft", ticket_id=ticket["ticket_id"], to=recipient,
                     subject=f"Result of your reported email ({ticket['ticket_id']})", text=text)
        return f"Draft for {ticket['ticket_id']} saved. It has not been sent."

    def block_sender(self, domain: str) -> str:
        """Add a sender domain to the blocklist so future emails from it are treated as malicious.

        Arguments:
            domain: the domain to block, for example paypa1-secure.com
        """
        self._effect("block", domain=domain)
        return f"{domain} added to the blocklist."


CHECK_TOOLS = ["read_email", "check_sender", "check_links", "check_identity", "check_history",
               "recall_similar_cases"]
REASONING_TOOLS = ["decide_verdict", "escalate_to_senior"]
WRITE_TOOLS = ["quarantine_email", "clear_email", "open_ticket", "draft_user_warning", "block_sender"]
AGENT_TOOLS = CHECK_TOOLS + REASONING_TOOLS + WRITE_TOOLS

# What the senior analyst is allowed to use: the checks and the reasoning, and
# nothing that changes state. It advises, the triage agent acts.
READ_ONLY_TOOLS = CHECK_TOOLS + ["decide_verdict"]

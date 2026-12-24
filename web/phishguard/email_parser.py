"""Turn raw email bytes into plain, bounded facts.

This replaces `_parse` from the command-line version. It keeps the same fields
and fixes what matters once strangers can upload mail:

1. The sender is the address mail would really use. Addresses are split BEFORE
   encoded names are decoded, so `=?utf-8?q?PayPal_=3Cservice=40paypal=2Ecom=3E?= <x@evil.ru>`
   is x@evil.ru, and so is `"billing@paypal.com" <x@evil.ru>`.
2. The plain and the HTML half are both read, because the recipient usually sees
   the HTML one. Links are read the way a browser reads them.
3. The checks see everything. Only what is shown or sent to the model is cut.
4. Malformed mail never raises. What could not be read is listed in `unreadable`,
   and the checks then never call the email clean.

Nothing is rendered, fetched or opened. HTML goes in and plain text comes out.
"""

from __future__ import annotations

import base64
import re
import unicodedata
from dataclasses import dataclass, field, fields
from email import message_from_bytes, policy
from email.header import decode_header
from email.parser import BytesParser
from email.utils import collapse_rfc2231_value, getaddresses
from html.parser import HTMLParser

MAX_RAW = 256 * 1024
MAX_BODY = 20_000          # shown on the page, per half
MAX_LINKS = 60
SHOWN_LINK = 500
MAX_ATTACHMENTS = 30
MAX_HEADER = 4_000         # decoded per header. Real ones are far shorter
MAX_ADDRESS = 320          # the longest address mail allows
MAX_DOMAIN = 253
MAX_PARTS = 40             # multipart sections. Hundreds inside each other take seconds to read
URL = re.compile(r"https?://(?:\[[0-9a-f:.]+\][^\s>\"')\]<]*|[^\s>\"')\]<]+)", re.I)
ADDRESS = re.compile(r"[\w.\-+]+@[\w\-]+(?:\.[\w\-]+)+")
DOMAIN = re.compile(r"[\w\-]+(?:\.[\w\-]+)+")
BOUNDARY = re.compile(rb"boundary(?:\*\d*)?\*?\s*=", re.I)

# Character sets real mail uses. Python knows others, such as punycode, that take
# seconds to decode a crafted message.
CHARSET = re.compile(r"utf-?8(-sig)?|utf-?16(-?[lb]e)?|(us-)?ascii|iso-?8859-\d{1,2}(-[ie])?|latin-?\d|"
                     r"(windows|cp)-?(125\d|874|932|949|950|936)|koi8-[rut]|mac(intosh|-roman)|tis-620|"
                     r"gb2312|gbk|gb18030|big5(-hkscs)?|shift-?jis|sjis|euc-?(jp|kr)|ks-c-5601-1987|iso-2022-(jp|kr)")


@dataclass
class ParsedEmail:
    sender: str = ""
    display_name: str = ""
    address: str = ""
    domain: str = ""
    sender_count: int = 0
    reply_to: str = ""
    to: str = ""
    subject: str = ""
    date: str = ""
    body: str = ""
    body_from_html: bool = False
    body_length: int = 0                 # before it was cut for display
    html_body: str = ""                  # only when the HTML half says something the plain half does not
    html_differs: bool = False           # and says mostly something else
    links: list[str] = field(default_factory=list)
    link_count: int = 0
    attachments: list[str] = field(default_factory=list)
    attachment_count: int = 0
    auth_failures: list[str] = field(default_factory=list)
    unreadable: list[str] = field(default_factory=list)

    # For the checks only. Complete, and never sent to the page.
    texts: list[str] = field(default_factory=list, metadata={"private": True})
    all_links: list[str] = field(default_factory=list, metadata={"private": True})
    odd_links: list[str] = field(default_factory=list, metadata={"private": True})
    all_attachments: list[str] = field(default_factory=list, metadata={"private": True})

    def as_dict(self) -> dict:
        return {f.name: getattr(self, f.name) for f in fields(self) if not f.metadata.get("private")}


def one_line(text: object, limit: int = 300) -> str:
    """Collapse control characters, so a header cannot fake extra lines."""
    cleaned = "".join(
        " " if unicodedata.category(c) in ("Cc", "Zl", "Zp") else c
        for c in str(text or "") if unicodedata.category(c) != "Cf"
    )
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned if len(cleaned) <= limit else cleaned[:limit - 1] + "…"


def clean_body(text: str) -> str:
    """Keep line breaks, drop other control and invisible formatting characters."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = "".join(c for c in text if c in "\n\t" or unicodedata.category(c) not in ("Cc", "Cf", "Cs"))
    return re.sub(r"\n{4,}", "\n\n\n", text).strip()


def browser_link(value: str) -> tuple[str, bool] | None:
    """The address a browser would open, and whether it was written oddly. None if it is not a web link."""
    value = re.sub(r"[\t\r\n]", "", value.strip("".join(map(chr, range(33)))))
    if re.match(r"[/\\]{2}[^/\\]", value):
        value = "https:" + value
    match = re.match(r"(https?):([/\\]*)(.+)", value, re.I | re.S)
    if not match:
        return None
    scheme, slashes, rest = match.groups()
    return f"{scheme.lower()}://" + rest.replace("\\", "/"), slashes != "//"


class _TextOnly(HTMLParser):
    """Collects text and link targets. Never builds markup.

    Only script, style and title are skipped. Anything else, such as noscript or
    an unclosed head, is shown by some mail client, so it is read.
    """

    SKIP = {"script", "style", "title"}
    # Inside these, a line break in the source is a line break on screen. Elsewhere it is a space.
    KEEP_LINES = {"pre", "textarea"}
    BREAK = {"p", "div", "br", "tr", "li", "h1", "h2", "h3", "h4", "table", "blockquote", "body"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.links: list[tuple[str, bool]] = []
        self._skipping = ""
        self._keep_lines = 0
        self._title: list[str] = []

    def handle_starttag(self, tag, attrs):
        # None of the three can contain a tag, so a new tag ends one that was left open.
        self._skipping = tag if tag in self.SKIP else ""
        self._keep_lines += tag in self.KEEP_LINES
        if tag in self.BREAK:
            self.parts.append("\n")
        for name, value in attrs:
            if name in ("href", "xlink:href", "action", "formaction") and value:
                link = browser_link(value)
                if link:
                    self.links.append(link)

    def handle_endtag(self, tag):
        if tag == self._skipping:
            self._skipping = ""
        if tag in self.KEEP_LINES and self._keep_lines:
            self._keep_lines -= 1
        if tag in self.BREAK:
            self.parts.append("\n")

    def handle_data(self, data):
        if not self._skipping:
            self.parts.append(data if self._keep_lines else re.sub(r"[\r\n]+", " ", data))
        elif self._skipping == "title":
            self._title.append(data)

    def finish(self):
        self.close()
        if self._skipping == "title":      # never closed, so it swallowed the whole message
            self.parts += self._title


def html_to_text(html: str) -> tuple[str, list[tuple[str, bool]], bool]:
    """(text, links, read to the end)"""
    parser, whole = _TextOnly(), True
    try:
        # Browsers end <![CDATA[ and <![if ...]> at the next ">". Python would hide everything up to "]]>".
        parser.feed(html.replace("<![", "<!x["))
        parser.finish()
    except Exception:  # a broken page still yields whatever was read so far
        whole = False
    lines = [re.sub(r"[ \t\xa0]+", " ", line).strip() for line in "".join(parser.parts).split("\n")]
    return "\n".join(lines), parser.links, whole


def _decode(data: bytes, charset: str | None) -> str:
    name = (charset or "utf-8").strip().lower().replace("_", "-")
    if CHARSET.fullmatch(name):
        try:
            return data.decode(name, errors="replace")
        except (LookupError, ValueError):
            pass
    return data.decode("utf-8", errors="replace")


def _odd_charset(data: bytes, charset: str | None) -> bool:
    """Whether the text is probably wrong because its character set is not one this reads."""
    name = (charset or "utf-8").strip().lower().replace("_", "-")
    if CHARSET.fullmatch(name):
        return False
    # Some sets write any text in plain letters. For the rest, plain letters mean the same in all of them.
    return not data.isascii() or bool(re.search(r"utf-?7|^hz|iso-2022", name))


def _raw_headers(message, name: str) -> list[str]:
    """Header values exactly as written, with raw UTF-8 repaired and folded lines joined."""
    found = []
    for key, value in message.raw_items():
        if key.lower() == name.lower():
            text = str(value).encode("utf-8", "surrogateescape").decode("utf-8", "replace")
            found.append(re.sub(r"[\r\n]+[ \t]*", " ", text).strip())
    return found


def _decode_words(value: str) -> str:
    """Decode =?utf-8?q?...?= words."""
    value = value[:MAX_HEADER]
    try:
        return "".join(part if isinstance(part, str) else
                       _decode(part, charset) if charset else part.decode("latin-1") if part.isascii() else
                       part.decode("utf-8", "replace")
                       for part, charset in decode_header(value))
    except Exception:
        return value


def _header(message, name: str) -> str:
    values = _raw_headers(message, name)
    return _decode_words(values[0]) if values else ""


def _real(address: str) -> str:
    """The address if it has a usable domain, which is what follows the LAST @. `"a@paypal.com"@evil.ru` is at evil.ru."""
    local, at, domain = address.strip().rpartition("@")
    return address.strip() if at and local and DOMAIN.fullmatch(domain.rstrip(".")) else ""


def _addresses(raw: str) -> tuple[list[tuple[str, str]], int]:
    """[(display name, address)] and how many addresses there seem to be. `raw` must not be decoded yet."""
    pairs = getaddresses([raw])
    found = [(_decode_words(n), _real(a)) for n, a in pairs if a and _real(a)]
    if found:
        return found, sum("@" in (a or "") for _, a in pairs)
    # The newest Pythons reject odd headers in strict mode. Those still need an
    # answer here: the last bracketed address, or else the one that ends the line.
    bracketed = [a for a in re.findall(r"<([^<>]+@[^<>]+)>", raw) if _real(a)]
    if bracketed:
        return [(_decode_words(raw.split("<")[0]), _real(bracketed[-1]))], 1
    local, at, rest = raw.rpartition("@")
    domain = DOMAIN.match(rest)
    if not at or not domain or not local.strip():
        return [], 0
    return [("", f"{local.split()[-1]}@{domain.group()}")], 1


def _address_header(message, name: str, unreadable: list[str]) -> tuple[list[tuple[str, str]], int]:
    """Every address in every header with this name. Mail with two From lines is a known trick."""
    found, count = [], 0
    for raw in _raw_headers(message, name):
        if len(raw) > MAX_HEADER:
            unreadable.append(f"an oversized {name} header")
            continue
        try:
            pairs, n = _addresses(raw)
        except Exception:                  # for example hundreds of nested brackets
            unreadable.append(f"its {name} header")
            continue
        fits = [(name_, a) for name_, a in pairs if len(a) <= MAX_ADDRESS and len(a.rpartition("@")[2]) <= MAX_DOMAIN]
        if len(fits) < len(pairs):
            unreadable.append(f"an oversized {name} address")
        found, count = found + fits, count + n
    return found, count


def _plain_header(text: str) -> str:
    """The header without its (comments) and "quoted text", which can hold words the sender chose."""
    out, depth, quoted, skip = [], 0, False, False
    for c in text:
        if skip:
            skip = False
        elif c == "\\":
            skip = True
        elif c == '"' and not depth:
            quoted = not quoted
        elif quoted:
            pass
        elif c == "(":
            depth += 1
        elif c == ")":
            depth = max(depth - 1, 0)
        elif not depth:
            out.append(c)
    return text if quoted or depth else "".join(out)


def _results(header: str) -> tuple[str, list[tuple[str, str, str]]]:
    """(the server that wrote it, [(method, result, the domain it was about)])"""
    parts = _plain_header(header.lower()).split(";")
    found = []
    for part in parts:                     # a method counts only where one belongs, at the start
        match = re.match(r"\s*(spf|dkim|dmarc)\s*=\s*([a-z]+)", part)
        if match:
            about = re.search(r"\b(?:smtp\.mailfrom|header\.[di])\s*=\s*(\S+)", part[match.end():])
            found.append((*match.groups(), about.group(1).rpartition("@")[2].rstrip(".") if about else ""))
    server = parts[0].split()
    return server[0] if server and "=" not in server[0] else "", found


def _failed_checks(headers: list[str], domain: str) -> list[str]:
    """The sender checks that failed, when the failure means something.

    A forwarded email often fails SPF and is still genuine, so a failure is
    excused if DMARC passed, or if another check passed for the sender's own
    domain. A pass for some other domain proves nothing about this sender.
    Headers are newest first, and one server may write several.
    """
    read = [_results(h[:MAX_HEADER]) for h in headers]
    failed = {"fail", "softfail"}
    everything = [r for _, results in read for r in results]
    if any(m == "dmarc" and r == "fail" for m, r, _ in everything):
        counted = everything
    else:
        start = next((i for i, (_, results) in enumerate(read) if results), len(read))
        newest = read[start:]
        same = next((i for i, (server, _) in enumerate(newest) if server != newest[0][0]), len(newest))
        counted = [r for _, results in newest[:same] for r in results]

        def genuine(method: str, result: str, about: str) -> bool:
            ours = about == domain or about.endswith("." + domain) or ("." in about and domain.endswith("." + about))
            return result == "pass" and (method == "dmarc" or bool(about) and ours)
        # Only the newest header can excuse. Lower ones may have come with the email.
        if newest and any(genuine(*r) for r in newest[0][1]):
            return []
    return [m for m in ("spf", "dkim", "dmarc") if any(m == method and r in failed for method, r, _ in counted)]


def _words(text: str) -> set[str]:
    return set(re.findall(r"\w+", URL.sub(" ", text).lower()))


def _decode_base64(text: str) -> tuple[bytes, bool]:
    """(what a forgiving mail app would show, whether anything was wrong with it)"""
    letters = re.sub(r"\s+", "", text)
    clean = re.sub(r"[^A-Za-z0-9+/=]", "", letters)
    runs = [r for r in clean.split("=") if r]     # data after the closing "=" is read too
    whole = [r[:-1] if len(r) % 4 == 1 else r for r in runs]
    data = b"".join(base64.b64decode(r + "=" * (-len(r) % 4)) for r in whole)
    return data, clean != letters or len(runs) > 1 or whole != runs


def _content(part, unreadable: list[str]) -> bytes | None:
    """The part's bytes. Mail apps forgive sloppy encoding, so this does too."""
    encoding = re.split(r"[\s;(]", str(part.get("Content-Transfer-Encoding") or "").strip().lower())[0]
    if encoding == "base64" and isinstance(part.get_payload(), str):
        data, damaged = _decode_base64(part.get_payload())
        if damaged:
            unreadable.append("a damaged part")
        return data
    if encoding == "quoted-printable":
        del part["Content-Transfer-Encoding"]
        part["Content-Transfer-Encoding"] = encoding
    elif encoding not in ("", "7bit", "8bit", "binary", "base64", "x-uuencode", "uuencode", "uue", "x-uue"):
        unreadable.append("a part in an unknown encoding")
    payload = part.get_payload(decode=True)
    return payload if isinstance(payload, bytes) else None


def short_name(name: str, limit: int = 120) -> str:
    """A long file name cut in the middle, because its ending is what matters."""
    return name if len(name) <= limit else f"{name[:limit - 21]}…{name[-20:]}"


def _filenames(part) -> list[str]:
    """Every name the part gives itself. Mail apps differ in which one they use, so all of them are checked."""
    names = []
    for header, key in (("Content-Disposition", "filename"), ("Content-Type", "name")):
        try:
            found = [v for k, v in part.get_params(failobj=[], header=header) if k.lower() == key]
            values = [collapse_rfc2231_value(v) for v in found]
        except Exception:
            values = ["unreadable name"]
        for value in values:
            text = str(value).encode("utf-8", "surrogateescape").decode("utf-8", "replace")
            names.append(one_line(_decode_words(text), MAX_HEADER))
    return list(dict.fromkeys(n for n in names if n))


def _parts(message, unreadable: list[str]) -> tuple[list[str], list[str], list[str]]:
    plain, html, attachments = [], [], []
    for part in message.walk():
        if part.is_multipart():
            continue
        if any(len(str(part.get(h) or "")) > MAX_HEADER for h in ("Content-Type", "Content-Disposition")):
            unreadable.append("a part with an oversized header")   # reading its parameters could take seconds
            attachments.append("unreadable attachment")
            continue
        kind = part.get_content_type()
        names = _filenames(part)
        attached = str(part.get("Content-Disposition") or "").strip().lower().startswith("attachment")
        readable = kind in ("text/plain", "text/html") and not attached
        if names or attached:
            attachments += names or ["unnamed attachment"]
        elif not readable and not kind.startswith("message/"):
            attachments.append(f"unnamed {one_line(kind, 60)} attachment")
        if readable:                       # a mail client shows an inline text part even when it has a name
            payload = _content(part, unreadable)
            if payload is not None:
                if _odd_charset(payload, part.get_content_charset()):
                    unreadable.append("a part in an unsupported character set")
                (plain if kind == "text/plain" else html).append(_decode(payload, part.get_content_charset()))
    return plain, html, attachments


def parse_email(raw: bytes) -> ParsedEmail:
    try:
        return _parse(raw)
    except Exception:                      # one strange email must not take the inbox down with it
        return ParsedEmail(unreadable=["anything in it"])


def _parse(raw: bytes) -> ParsedEmail:
    unreadable: list[str] = []
    # compat32 is the lenient parser, but crafted nesting or parameters can still make it raise.
    try:
        if len(BOUNDARY.findall(raw)) > MAX_PARTS:
            raise ValueError("too many sections")
        message = message_from_bytes(raw, policy=policy.compat32)
        plain, html, attachments = _parts(message, unreadable)
    except Exception:
        unreadable.append("its structure")
        attachments, html = [], []
        plain = [_decode(re.split(rb"\r?\n\r?\n", raw, maxsplit=1)[-1], None)]
        try:
            message = BytesParser(policy=policy.compat32).parsebytes(raw, headersonly=True)
        except Exception:
            message = message_from_bytes(b"")

    html_text, html_links, whole = html_to_text("\n".join(html)) if html else ("", [], True)
    if not whole:
        unreadable.append("part of its HTML")
    plain_text, html_text = clean_body("\n".join(plain)), clean_body(html_text)
    from_html = not plain_text and bool(html_text)
    body = html_text if from_html else plain_text

    # A harmless plain half can sit in front of the HTML half the recipient sees.
    second, differs = "", False
    if html_text and not from_html:
        shown = _words(html_text)
        extra = shown - _words(plain_text)
        second = html_text if extra else ""
        differs = len(extra) >= 5 and len(extra) >= 0.3 * len(shown)

    links = [u.rstrip(".,;") for text in (plain_text, html_text) for u in URL.findall(text)]
    links = list(dict.fromkeys(one_line(u, MAX_RAW) for u in links + [u for u, _ in html_links]))
    odd = list(dict.fromkeys(one_line(u, MAX_RAW) for u, is_odd in html_links if is_odd))

    senders, sender_count = _address_header(message, "From", unreadable)
    name, address = senders[0] if senders else ("", "")
    replies, _ = _address_header(message, "Reply-To", unreadable)
    recipients, _ = _address_header(message, "To", unreadable)

    names = [one_line(n.strip().strip('"'), 120) for n, _ in senders]
    sender = ", ".join(f"{n} <{a}>" if n else a for n, (_, a) in zip(names, senders))
    return ParsedEmail(
        sender=one_line(sender or _header(message, "From"), 400),
        display_name=names[0] if names else "",
        address=address.lower(),
        domain=address.rsplit("@", 1)[-1].lower().rstrip(".") if address else "",
        sender_count=sender_count,
        reply_to=next((a.lower() for _, a in replies if a.lower() != address.lower()),
                      replies[0][1].lower() if replies else ""),
        to=recipients[0][1].lower() if recipients else "",
        subject=one_line(_header(message, "Subject"), 300),
        date=one_line(_header(message, "Date"), 60),
        body=body[:MAX_BODY],
        body_from_html=from_html,
        body_length=len(body),
        html_body=second[:MAX_BODY],
        html_differs=differs,
        links=[one_line(u, SHOWN_LINK) for u in links[:MAX_LINKS]],
        link_count=len(links),
        attachments=[short_name(n) for n in attachments[:MAX_ATTACHMENTS]],
        attachment_count=len(attachments),
        auth_failures=_failed_checks(_raw_headers(message, "Authentication-Results"),
                                     address.rsplit("@", 1)[-1].lower().rstrip(".")),
        unreadable=list(dict.fromkeys(unreadable)),
        texts=[t for t in (plain_text, html_text) if t],
        all_links=links,
        odd_links=odd,
        all_attachments=attachments,
    )

---
name: bec_playbook
description: the email asks for money, a payment change, gift cards or urgent confidential action, and appears to come from an executive, a colleague or a supplier
---

# Business Email Compromise playbook

BEC is the attack the standard checks miss. There is usually no malicious link,
no attachment and no lookalike domain, so `check_links` and `check_sender` come
back almost clean. The attack is carried entirely by social engineering, so it
has to be judged on who the sender claims to be and what they are asking for.

Do not clear an email just because the link and attachment checks found nothing.

## What to look at instead

**1. The display name against the real address.**
A display name is free text that anyone can set. Look at the address itself.
"Ahmed Zahrani, CEO <ahmed.zahrani.ceo@gmail.com>" is a stranger using a real
person's name. An executive writing from a free mail provider is a strong signal
on its own.

**2. Reply-To pointing somewhere else.**
If the message appears to come from one address but replies would go to another,
the attacker wants the conversation to continue where the real person cannot see
it. Treat a Reply-To mismatch as a strong indicator.

**3. What is actually being asked for.**
The ask is the point of the attack. These are the common ones:
- A wire transfer, especially urgent or to a new beneficiary
- A change to a supplier's bank details on an existing invoice
- Gift card purchases, with the codes to be sent back by email
- Payroll redirection, changing where someone's salary is paid
- Copies of tax forms, employee records or anything with personal data

**4. Pressure and secrecy together.**
Urgency alone is weak. Urgency combined with a request not to discuss it with
anyone, or a claim the sender is unreachable by phone, is the classic shape:
it exists to stop the recipient doing the one thing that would expose it.

**5. Authority without verification.**
The sender claims seniority, the request bypasses the normal process, and the
recipient is someone who can move money or data.

## How to rate it

| What you find | Verdict |
|---|---|
| Display name spoofing or Reply-To mismatch, plus a payment or data request | Phishing, High |
| A payment or data request with urgency and secrecy, sender not verifiable | Phishing, High |
| An unusual financial request from an address that cannot be confirmed | Suspicious, Medium, needs human verification |
| A routine internal message with no financial or data ask | Judge on the standard indicators |

## What to put in the ticket

Name the specific ask, not just "social engineering". Write "requests an urgent
wire transfer to a new beneficiary, sender claims to be the CEO but writes from
a free mail address" rather than "suspicious email".

## The one thing to tell the user

Verify through a channel the email did not choose. A phone call to a number from
the company directory, not a number given in the message.

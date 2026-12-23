---
name: credential_harvesting_playbook
description: the email asks the reader to sign in, verify an account, reset a password or confirm identity through a link
---

# Credential harvesting playbook

The goal of this attack is a password, so everything in the email is arranged to
get the reader onto a fake login page while they are not thinking carefully.

## The shape of the attack

**1. A reason the account is at risk.**
Suspended, locked, expiring, unusual sign-in detected, storage full, payment
failed. The pretext does not have to be plausible, only alarming enough to make
clicking feel like the safe option.

**2. A deadline.**
24 hours, today, immediately. The deadline exists to prevent the reader from
checking with anyone.

**3. A link that hides where it goes.**
Any of these is a strong indicator:
- A shortener such as bit.ly or tinyurl, which conceals the destination entirely
- A raw IP address instead of a domain name
- Display text that names a brand while the href points elsewhere
- A domain that imitates a real one: digit substitution such as paypa1, an extra
  word such as microsoft-verify-login, or an unexpected suffix
- Plain http for a page that is supposedly a login

**4. A brand the reader already trusts.**
Microsoft, PayPal, the bank, the university IT service, the internal helpdesk.
Check whether the sending domain is actually that organisation's domain, not
merely similar to it.

## How to rate it

| What you find | Verdict |
|---|---|
| Lookalike domain plus a hidden link plus a sign-in request | Phishing, High |
| A sign-in request with a hidden destination, sender not on the allowlist | Phishing, High |
| A brand pretext and urgency, but the link resolves to the real domain | Suspicious, Medium |
| An expected notification from an allowlisted sender, no credential request | Legitimate, judge normally |

## Things that look bad but are not conclusive

A password expiry notice from the organisation's own allowlisted domain is
routine. An unencrypted link on a page that holds nothing sensitive is weak on
its own. Weigh these with the rest rather than treating either as decisive.

## What to put in the ticket

Record the destination exactly as it appeared, including the shortener or the IP
address, because that is what the rest of the team will search for when checking
whether anyone else received it.

## The one thing to tell the user

If they entered a password anywhere from that email, change it now, and change
it anywhere else the same password was used.

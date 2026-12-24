"""Create .env.local with a random passcode and signing secret. Never overwrites an existing file."""

import secrets
from pathlib import Path

root = Path(__file__).resolve().parent.parent
target = root / ".env.local"
if target.exists():
    raise SystemExit(".env.local already exists, so it was left alone.")
text = (root / ".env.example").read_text(encoding="utf-8")
text = text.replace("DEMO_PASSCODE=", f"DEMO_PASSCODE={secrets.token_hex(6)}")
text = text.replace("STATE_SECRET=", f"STATE_SECRET={secrets.token_hex(32)}")
target.write_text(text.split("\n", 3)[3], encoding="utf-8")
print(f"Created {target}\nOpen it, paste your Gemini key after GEMINI_API_KEY= and save.")

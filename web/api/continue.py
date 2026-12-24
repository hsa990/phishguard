"""POST /api/continue"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from phishguard.http_handler import ApiHandler  # noqa: E402


class handler(ApiHandler):
    endpoint = "continue"

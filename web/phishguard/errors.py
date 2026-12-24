"""Errors that must never be mistaken for a tool result or a verdict."""

from __future__ import annotations


class ProviderError(RuntimeError):
    """The model could not be reached or gave nothing usable.

    `code` and `public` are safe to show in the browser. The provider's own
    response body never goes in here, because it can hold account details.
    """

    MESSAGES = {
        "rate_limited": "The model's rate limit was reached. Wait a moment, then retry.",
        "daily_quota": "The model's daily free quota is used up. Try again tomorrow, or use the recorded run.",
        "overloaded": "The model service is busy right now. Retry in a moment.",
        "timeout": "The model took too long to answer. Retry to continue from the last step.",
        "unreachable": "The model service could not be reached. Check the connection, then retry.",
        "auth": "The server's model key was rejected. The site owner needs to check it.",
        "bad_model": "The configured model was not found. The site owner needs to check LLM_MODEL.",
        "blocked": "The model provider refused to process this email. No verdict was made.",
        "bad_response": "The model sent an answer that could not be read. Retry to continue from the last step.",
        "not_configured": "The server has no model key yet. The site owner needs to add one.",
    }
    RETRYABLE = {"rate_limited", "overloaded", "timeout", "unreachable", "bad_response"}

    def __init__(self, code: str, retry_after: float | None = None):
        self.code = code if code in self.MESSAGES else "bad_response"
        self.public = self.MESSAGES[self.code]
        self.retryable = self.code in self.RETRYABLE
        self.retry_after = retry_after
        super().__init__(self.code)


class NeedMoreTime(Exception):
    """Not enough of this request is left for another model call."""


class CallLimit(Exception):
    """This run has used its whole allowance of model calls."""


class PendingApproval(Exception):
    """A tool that changes something was requested and needs a person's decision."""

    def __init__(self, name: str, kwargs: dict):
        self.name, self.kwargs = name, kwargs
        super().__init__(name)


class BadRequest(ValueError):
    """The browser sent something invalid. The message is safe to show."""

    def __init__(self, message: str, status: int = 400, code: str = "bad_request"):
        self.status, self.code = status, code
        super().__init__(message)


class ClientGone(Exception):
    """The browser closed the connection, so there is nobody to work for."""

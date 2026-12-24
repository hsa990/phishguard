"""Both providers' translations, with the network replaced by a mock."""

import io
import json
import socket
import threading
import time
import unittest
import urllib.error
from unittest import mock

from phishguard.errors import ProviderError
from phishguard.providers import gemini, get_provider, http, ollama
from phishguard.TinyAgent import tool_to_schema

CALLS = [{"id": "g1", "type": "function", "thought_signature": "sig==",
          "function": {"name": "check_links", "arguments": '{"email_file": "009.eml"}'}},
         {"id": "local-2-1", "type": "function", "function": {"name": "bec_playbook", "arguments": "{}"}}]
MESSAGES = [
    {"role": "system", "content": "rules"}, {"role": "user", "content": "task"},
    {"role": "assistant", "content": "", "tool_calls": CALLS},
    {"role": "tool", "content": "clean", "tool_call_id": "g1", "name": "check_links"},
    {"role": "tool", "content": "playbook", "tool_call_id": "local-2-1", "name": "bec_playbook"},
    {"role": "assistant", "content": ""},
    {"role": "user", "content": "go on"},
]


def http_error(status, body="{}"):
    return urllib.error.HTTPError("https://x", status, "x", {}, io.BytesIO(body.encode()))


class Gemini(unittest.TestCase):
    def test_messages_become_contents(self):
        system, contents = gemini.to_contents(MESSAGES)
        self.assertEqual(system, "rules")
        self.assertEqual([c["role"] for c in contents], ["user", "model", "user"])
        first, second = contents[1]["parts"]
        self.assertEqual(first, {"functionCall": {"name": "check_links", "args": {"email_file": "009.eml"}, "id": "g1"},
                                 "thoughtSignature": "sig=="})
        self.assertNotIn("id", second["functionCall"])
        one, two, text = contents[2]["parts"]
        self.assertEqual(one["functionResponse"], {"name": "check_links", "response": {"result": "clean"}, "id": "g1"})
        self.assertEqual(two["functionResponse"]["name"], "bec_playbook")
        self.assertEqual(text, {"text": "go on"})

    def test_tool_schemas(self):
        def with_args(email_file: str, count: int = 1) -> str:
            """Doc."""

        def without() -> str:
            """Doc."""
        a, b = gemini.to_declarations([tool_to_schema(with_args), tool_to_schema(without)])
        self.assertEqual(a["parameters"], {"type": "OBJECT", "required": ["email_file"], "properties": {
            "email_file": {"type": "STRING"}, "count": {"type": "INTEGER"}}})
        self.assertNotIn("parameters", b)

    def test_reply_is_unpacked(self):
        r = gemini.from_reply({"candidates": [{"content": {"parts": [
            {"text": "thinking", "thought": True}, {"text": "I will look."},
            {"functionCall": {"name": "read_email", "args": {"email_file": "009.eml"}}, "thoughtSignature": "s"}]}}],
            "usageMetadata": {"candidatesTokenCount": 5, "thoughtsTokenCount": 7}}, 4)
        self.assertEqual((r.reasoning, r.content, r.metadata["completion_tokens"]), ("thinking", "I will look.", 12))
        self.assertEqual(r.tool_calls[0]["thought_signature"], "s")
        self.assertEqual(json.loads(r.tool_calls[0]["function"]["arguments"]), {"email_file": "009.eml"})
        self.assertTrue(r.tool_calls[0]["id"].startswith("local-"))

    def test_blocked_and_malformed_replies(self):
        for reply in ({"promptFeedback": {"blockReason": "SAFETY"}}, {"candidates": [{"finishReason": "SAFETY"}]}):
            with self.assertRaises(ProviderError) as caught:
                gemini.from_reply(reply)
            self.assertEqual(caught.exception.code, "blocked")
        self.assertTrue(gemini.from_reply({"candidates": [{"finishReason": "MALFORMED_FUNCTION_CALL"}]}).malformed)

    def test_key_goes_in_the_header_never_the_address(self):
        reply = {"candidates": [{"content": {"parts": [{"text": "hi"}]}}]}
        with mock.patch.object(gemini, "post_json", return_value=reply) as post:
            get_provider({"GEMINI_API_KEY": "SECRET"}).generate(MESSAGES)
        url, payload, headers, _ = post.call_args.args
        self.assertNotIn("SECRET", url + json.dumps(payload))
        self.assertEqual(headers, {"x-goog-api-key": "SECRET"})
        self.assertIn("gemma-4-26b-a4b-it:generateContent", url)


class Ollama(unittest.TestCase):
    def test_round_trip(self):
        out = ollama.to_messages(MESSAGES)
        self.assertNotIn("thought_signature", out[2]["tool_calls"][0])
        self.assertEqual(out[3], {"role": "tool", "content": "clean", "tool_call_id": "g1"})
        r = ollama.from_reply({"choices": [{"message": {"content": None, "tool_calls": [
            {"id": "c1", "function": {"name": "read_email", "arguments": '{"email_file":"009.eml"}'}}]}}]})
        self.assertEqual((r.content, r.tool_calls[0]["id"], r.tool_calls[0]["function"]["name"]),
                         ("", "c1", "read_email"))

    def test_is_chosen_by_the_environment(self):
        self.assertEqual(get_provider({"LLM_PROVIDER": "ollama"}).model, "gemma4:e4b")
        for env in ({}, {"LLM_PROVIDER": "other", "GEMINI_API_KEY": "x"}):
            with self.assertRaises(ProviderError) as caught:
                get_provider(env)
            self.assertEqual(caught.exception.code, "not_configured")


class Retries(unittest.TestCase):
    def attempt(self, results, timeout=90):
        self.slept = []
        now = [0.0]

        def sleep(seconds):
            self.slept.append(seconds)
            now[0] += seconds

        effects = [r if isinstance(r, Exception) else io.BytesIO(r.encode()) for r in results]
        with mock.patch.object(http._opener, "open", side_effect=effects) as self.opened, mock.patch("builtins.print"):
            return http.post_json("https://x", {}, {}, timeout, sleep, lambda: now[0])

    def code(self, results, **kw):
        with self.assertRaises(ProviderError) as caught:
            self.attempt(results, **kw)
        return caught.exception.code

    def test_waits_as_long_as_google_asks_then_succeeds(self):
        self.assertEqual(self.attempt([http_error(429, '{"retryDelay": "12s"}'), '{"a": 1}']), {"a": 1})
        self.assertGreaterEqual(self.slept[0], 12)

    def test_waits_longer_each_time_then_gives_up(self):
        self.assertEqual(self.code([http_error(503)] * 20), "overloaded")
        self.assertEqual(self.opened.call_count, http.MAX_ATTEMPTS)
        self.assertEqual(len(self.slept), http.MAX_ATTEMPTS - 1)
        self.assertLess(self.slept[0], 4)
        self.assertGreater(self.slept[-1], 10)

    def test_a_busy_service_never_takes_longer_than_the_time_allowed(self):
        self.assertEqual(self.code([http_error(503)] * 20, timeout=20), "overloaded")
        self.assertLess(sum(self.slept), 20)

    def test_a_short_busy_spell_is_ridden_out(self):
        self.assertEqual(self.attempt([http_error(503)] * 4 + ['{"a": 1}']), {"a": 1})

    def test_does_not_wait_past_its_time(self):
        self.assertEqual(self.code([http_error(429, '{"retryDelay": "50s"}')], timeout=30), "rate_limited")
        self.assertEqual(self.slept, [])

    def test_errors_that_will_not_fix_themselves_are_not_retried(self):
        for status, body, code in ((429, "GenerateRequestsPerDayPerProject", "daily_quota"), (403, "", "auth"),
                                   (400, "API_KEY_INVALID", "auth"), (404, "", "bad_model"), (400, "", "bad_response")):
            with self.subTest(code):
                self.assertEqual(self.code([http_error(status, body)]), code)
                self.assertEqual(self.opened.call_count, 1)

    def test_timeout(self):
        self.assertEqual(self.code([TimeoutError()]), "timeout")


class RealConnections(unittest.TestCase):
    """Replies that break off or stall, from a real local server."""

    @staticmethod
    def take_request(connection):
        # All of it, as a real server does. Closing with some unread resets the connection and loses the reply.
        request = b""
        while b"\r\n\r\n" not in request:
            request += connection.recv(65_536) or b"\r\n\r\n"
        head, _, body = request.partition(b"\r\n\r\n")
        length = int(head.lower().partition(b"content-length:")[2].split(b"\r\n")[0] or 0)
        while len(body) < length:
            body += connection.recv(65_536) or b" " * length

    def serve(self, *replies):
        listener = socket.create_server(("127.0.0.1", 0))
        self.addCleanup(listener.close)
        self.served = 0

        def run():
            for pieces in replies:
                try:
                    connection, _ = listener.accept()
                except OSError:
                    return
                self.served += 1
                with connection:
                    self.take_request(connection)
                    try:
                        for piece in pieces:
                            if isinstance(piece, float):
                                time.sleep(piece)
                            else:
                                connection.sendall(piece)
                    except OSError:
                        pass
        threading.Thread(target=run, daemon=True).start()
        return f"http://127.0.0.1:{listener.getsockname()[1]}/"

    GOOD = [b'HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\n{"a": 1}']
    CUT = [b'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n40\r\n{"a": ']

    def post(self, url, timeout=20):
        with mock.patch("builtins.print"):
            return http.post_json(url, {}, {}, timeout, lambda s: None)

    def test_a_reply_that_breaks_off_is_tried_again(self):
        self.assertEqual(self.post(self.serve(self.CUT, self.GOOD)), {"a": 1})
        self.assertEqual(self.served, 2)

    def test_a_trickling_reply_ends_on_time(self):
        head = b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n"
        began = time.monotonic()
        with self.assertRaises(ProviderError) as caught:
            self.post(self.serve([head] + [b" ", 0.2] * 40), timeout=1.5)
        self.assertEqual(caught.exception.code, "timeout")
        self.assertLess(time.monotonic() - began, 3)

    def test_an_error_whose_text_stalls_is_still_an_ordinary_error(self):
        stalled = [b"HTTP/1.1 503 Busy\r\nContent-Length: 50\r\n\r\nx", 3.0]
        with self.assertRaises(ProviderError) as caught:
            self.post(self.serve(stalled), timeout=1.5)
        self.assertIn(caught.exception.code, ("overloaded", "timeout"))


if __name__ == "__main__":
    unittest.main()

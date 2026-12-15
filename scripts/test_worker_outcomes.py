import json
import unittest
from unittest.mock import Mock, patch

from worker_outcomes import check, query


def data(*rows):
    account = {"m19": [], "m20": list(rows), "m21": []}
    return {"data": {"viewer": {"accounts": [account]}}}


def row(status, interval=None):
    return {"dimensions": {"status": status}, "sum": {"requests": 999},
            "avg": {"sampleInterval": interval}}


class OutcomeTests(unittest.TestCase):
    def test_scope(self):
        text = query(True)
        self.assertEqual(text.count('scriptName: "podcast-player", isPreview: 0'), 3)
        self.assertIn('datetime_geq: "2026-12-15T04:19:00Z"', text)
        self.assertIn('datetime_lt: "2026-12-15T04:22:00Z"', text)

    def test_mixed(self):
        payload = data(row("exceeded_cpu", 5), row("exceededMemory", 1),
                       row("canceled"), row("sensitive"))
        self.assertEqual(check("tag", "token", Mock(return_value=payload)),
                         (True, "04:19 UTC - no data\n04:20 UTC - CPU limit, canceled, "
                          "memory limit, other / sampled\n04:21 UTC - no data"))

    def test_missing_sample_field(self):
        send = Mock(side_effect=[{"errors": [{"message": "unknown field avg"}]},
                                 data(row("success"))])
        ok, result = check("tag", "token", send)
        self.assertTrue(ok)
        self.assertIn("success / sampling unknown", result)
        self.assertNotIn("sampleInterval", send.call_args.args[0]["query"])

    def test_graphql_error_even_with_data(self):
        send = Mock(return_value=dict(data(), errors=[{"message": "sensitive"}]))
        ok, result = check("tag", "token", send)
        self.assertFalse(ok)
        self.assertNotIn("sensitive", result)
        send.assert_called_once()

    @patch("worker_outcomes.http.client.HTTPSConnection")
    def test_http(self, connection):
        response = connection.return_value.getresponse.return_value
        for code, reason in [(401, "Authentication"), (403, "Authentication"),
                             (302, "HTTP"), (500, "HTTP")]:
            response.status = code
            ok, result = check("tag", "token")
            self.assertFalse(ok)
            self.assertIn(reason, result)
        response.read.assert_not_called()
        response.status = 200
        response.read.return_value = json.dumps(data()).encode()
        self.assertEqual(check("tag", "token")[1].count("no data"), 3)

    def test_missing_input_or_data(self):
        send = Mock(return_value={"data": None})
        self.assertFalse(check("", "token", send)[0])
        send.assert_not_called()
        self.assertFalse(check("tag", "token", send)[0])

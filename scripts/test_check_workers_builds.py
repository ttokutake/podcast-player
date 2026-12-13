import json
import unittest

import check_workers_builds as checker


class CheckTests(unittest.TestCase):
    def setUp(self):
        self.config = json.loads(checker.CONFIG.read_text())
        self.tag = "a" * 32
        self.row = dict(self.config["expected"], external_script_id=self.tag,
                        trigger_name=self.tag, repo_connection={
                            "provider_type": "github", "provider_account_name": "ttokutake",
                            "repo_name": "podcast-player"})
        self.payload = {"success": True, "result": [self.row]}

    def check(self):
        return checker.compare(self.config, self.tag, self.payload)

    def test_matches(self):
        self.assertEqual(self.check()[0], 0)

    def test_drift_redacted(self):
        self.row.update(branch_includes=["release"], deploy_command="sensitive example")
        self.assertEqual(self.check(), (1, "drift: branch_includes, deploy_command"))

    def test_wrong_source(self):
        self.row["repo_connection"]["provider_account_name"] = "other"
        self.assertEqual(self.check()[0], 2)

    def test_wrong_tag(self):
        self.row["external_script_id"] = "other"
        self.assertEqual(self.check()[0], 2)

    def test_ambiguous(self):
        self.payload["result"].append(self.row)
        self.assertEqual(self.check()[0], 2)

    def test_invalid_boolean(self):
        self.row["build_caching_enabled"] = 1
        self.assertEqual(self.check()[0], 2)

    def test_missing_field(self):
        del self.row["path_excludes"]
        self.assertEqual(self.check()[0], 2)

    def test_incomplete_list(self):
        self.payload["result_info"] = {"total_pages": 2}
        self.assertEqual(self.check()[0], 2)

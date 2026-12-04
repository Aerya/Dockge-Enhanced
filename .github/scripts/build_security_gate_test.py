import copy
import datetime
import json
import unittest

from build_security_gate import ROOT, npm_gate, trivy_gate


class BuildSecurityGateTest(unittest.TestCase):
    def setUp(self):
        self.policy = json.loads((ROOT / ".github/build-security-exception.json").read_text())
        self.today = datetime.date(2026, 12, 4)
        self.lock = {"packages": {"node_modules/tar": {"version": "7.5.22"}}}
        self.npm = {"auditReportVersion": 2, "vulnerabilities": {"tar": {
            "severity": "high", "nodes": ["node_modules/tar"],
            "via": [{"severity": "high", "url": self.policy["npm_advisories"][0]}]}}}
        self.trivy = {"SchemaVersion": 2, "Results": [{"Target": "package-lock.json", "Type": "npm",
            "Vulnerabilities": [{"Severity": "HIGH", "PkgName": "tar", "InstalledVersion": "7.5.22",
                "FixedVersion": "8.0.2", "VulnerabilityID": self.policy["trivy_advisories"][0]}]}]}

    def test_exact_known_build_findings_only(self):
        self.assertEqual(len(npm_gate(self.npm, self.lock, self.policy, self.today)[1]), 1)
        self.assertEqual(len(trivy_gate(self.trivy, self.policy, self.today)[1]), 1)

    def test_expiry_is_blocking_on_deadline(self):
        day = datetime.date.fromisoformat(self.policy["expires"])
        self.assertTrue(npm_gate(self.npm, self.lock, self.policy, day)[0])
        self.assertTrue(trivy_gate(self.trivy, self.policy, day)[0])

    def test_new_advisory_critical_nested_or_other_version_is_blocking(self):
        for field, value in [("VulnerabilityID", "CVE-new"), ("Severity", "CRITICAL"),
                             ("InstalledVersion", "8.0.1"), ("PkgName", "other")]:
            report = copy.deepcopy(self.trivy)
            report["Results"][0]["Vulnerabilities"][0][field] = value
            self.assertTrue(trivy_gate(report, self.policy, self.today)[0])
        self.npm["vulnerabilities"]["tar"]["nodes"].append("node_modules/other/node_modules/tar")
        self.assertTrue(npm_gate(self.npm, self.lock, self.policy, self.today)[0])

    def test_runtime_image_path_is_never_exempt(self):
        self.trivy["Results"][0]["Target"] = "app/package-lock.json"
        self.assertTrue(trivy_gate(self.trivy, self.policy, self.today)[0])

    def test_secrets_and_misconfigurations_still_block(self):
        self.trivy["Results"][0]["Secrets"] = [{"Severity": "HIGH", "RuleID": "secret"}]
        self.trivy["Results"][0]["Misconfigurations"] = [{"Severity": "CRITICAL", "ID": "config"}]
        self.assertEqual(len(trivy_gate(self.trivy, self.policy, self.today)[0]), 2)

    def test_invalid_reports_fail_closed(self):
        for report in ({}, {"error": "registry unavailable"}):
            with self.assertRaises(ValueError):
                npm_gate(report, self.lock, self.policy, self.today)
            with self.assertRaises(ValueError):
                trivy_gate(report, self.policy, self.today)


if __name__ == "__main__":
    unittest.main()

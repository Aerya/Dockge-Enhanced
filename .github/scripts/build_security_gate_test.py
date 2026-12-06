import copy
import unittest

from build_security_gate import npm_gate, trivy_gate


class BuildSecurityGateTest(unittest.TestCase):
    def setUp(self):
        self.npm = {"auditReportVersion": 2, "vulnerabilities": {"tar": {
            "severity": "high", "nodes": ["node_modules/tar"],
            "via": [{"severity": "high", "url": "https://github.com/advisories/GHSA-9239-v992-p74f"}]}}}
        self.trivy = {"SchemaVersion": 2, "Results": [{"Target": "package-lock.json", "Type": "npm",
            "Vulnerabilities": [{"Severity": "HIGH", "PkgName": "tar", "InstalledVersion": "7.5.24",
                "FixedVersion": "8.0.2", "VulnerabilityID": "CVE-2026-140240"}]}]}

    def test_previously_exempt_tar_is_blocking(self):
        self.assertEqual(len(npm_gate(self.npm)), 1)
        self.assertEqual(len(trivy_gate(self.trivy)), 1)

    def test_critical_and_other_packages_are_blocking(self):
        for field, value in [("Severity", "CRITICAL"), ("PkgName", "other")]:
            report = copy.deepcopy(self.trivy)
            report["Results"][0]["Vulnerabilities"][0][field] = value
            self.assertTrue(trivy_gate(report))

    def test_clean_reports_pass(self):
        self.assertEqual(npm_gate({"auditReportVersion": 2, "vulnerabilities": {}}), [])
        self.assertEqual(trivy_gate({"SchemaVersion": 2, "Results": []}), [])

    def test_existing_severity_and_fix_policy(self):
        self.trivy["Results"][0]["Vulnerabilities"][0]["Severity"] = "MEDIUM"
        self.assertEqual(trivy_gate(self.trivy), [])
        self.trivy["Results"][0]["Vulnerabilities"][0]["Severity"] = "HIGH"
        self.trivy["Results"][0]["Vulnerabilities"][0]["FixedVersion"] = ""
        self.assertEqual(trivy_gate(self.trivy), [])

    def test_secrets_and_misconfigurations_still_block(self):
        self.trivy["Results"][0]["Secrets"] = [{"Severity": "HIGH", "RuleID": "secret"}]
        self.trivy["Results"][0]["Misconfigurations"] = [{"Severity": "CRITICAL", "ID": "config"}]
        self.assertEqual(len(trivy_gate(self.trivy)), 3)

    def test_invalid_reports_fail_closed(self):
        for report in ({}, {"error": "registry unavailable"}):
            with self.assertRaises(ValueError):
                npm_gate(report)
            with self.assertRaises(ValueError):
                trivy_gate(report)


if __name__ == "__main__":
    unittest.main()

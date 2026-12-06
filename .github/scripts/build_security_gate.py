#!/usr/bin/env python3
"""Reject HIGH/CRITICAL source findings without build exceptions."""
import json
from pathlib import Path
import subprocess
import sys

from npm_audit_compare import findings, SEVERITY

ROOT = Path(__file__).resolve().parents[2]


def npm_gate(report):
    return [f"{package}: {advisory}"
            for (package, advisory), severity in findings(report).items()
            if severity >= SEVERITY["high"]]


def trivy_gate(report):
    if report.get("SchemaVersion") != 2 or not isinstance(report.get("Results"), list):
        raise ValueError("Invalid Trivy report")
    problems = []
    for result in report["Results"]:
        for item in result.get("Vulnerabilities") or []:
            if item.get("Severity") not in {"HIGH", "CRITICAL"} or not item.get("FixedVersion"):
                continue
            advisory = item.get("VulnerabilityID")
            problems.append(f"{result.get('Target')}: {advisory}")
        for key in ("Secrets", "Misconfigurations"):
            for item in result.get(key) or []:
                if item.get("Severity") in {"HIGH", "CRITICAL"} and item.get("Status", "FAIL") == "FAIL":
                    problems.append(f"{key}: {item.get('ID') or item.get('RuleID')}")
    return problems


def main():
    if sys.argv[1] == "npm":
        audit = subprocess.run(["npm", "audit", "--json"], cwd=ROOT, capture_output=True, text=True)
        if audit.returncode not in (0, 1):
            raise ValueError(f"npm audit failed with exit code {audit.returncode}")
        report = json.loads(audit.stdout)
        Path(sys.argv[2]).write_text(audit.stdout)
        problems = npm_gate(report)
    elif sys.argv[1] == "trivy":
        problems = trivy_gate(json.loads(Path(sys.argv[2]).read_text()))
    else:
        raise ValueError("Expected npm or trivy")
    for item in problems:
        print(f"BLOCKED: {item}")
    print(f"Source audit: {len(problems)} blocking findings; no exceptions")
    return int(bool(problems))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, KeyError, OSError, IndexError) as error:
        print(f"Source audit failed: {error}", file=sys.stderr)
        sys.exit(2)

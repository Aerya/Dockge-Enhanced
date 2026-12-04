#!/usr/bin/env python3
"""Gate source audits with a time-limited, build-only tar exception.

Raw reports remain available; production image scans never use this policy.
"""
import datetime
import json
from pathlib import Path
import subprocess
import sys

from npm_audit_compare import findings, SEVERITY

ROOT = Path(__file__).resolve().parents[2]


def active(policy, today):
    return today < datetime.date.fromisoformat(policy["expires"])


def npm_gate(report, lock, policy, today):
    problems = []
    accepted = []
    for (package, advisory), severity in findings(report).items():
        if severity < SEVERITY["high"]:
            continue
        entry = report["vulnerabilities"][package]
        version = lock.get("packages", {}).get(policy["node"], {}).get("version")
        if (active(policy, today) and package == policy["package"]
                and severity == SEVERITY["high"]
                and entry.get("nodes") == [policy["node"]]
                and version in policy["versions"]
                and advisory in policy["npm_advisories"]):
            accepted.append(advisory)
        else:
            problems.append(f"{package}: {advisory}")
    return problems, accepted


def trivy_gate(report, policy, today):
    if report.get("SchemaVersion") != 2 or not isinstance(report.get("Results"), list):
        raise ValueError("Invalid Trivy report")
    problems, accepted = [], []
    for result in report["Results"]:
        for item in result.get("Vulnerabilities") or []:
            if item.get("Severity") not in {"HIGH", "CRITICAL"} or not item.get("FixedVersion"):
                continue
            advisory = item.get("VulnerabilityID")
            if (active(policy, today) and result.get("Target") == "package-lock.json"
                    and result.get("Type") == "npm"
                    and item.get("PkgName") == policy["package"]
                    and item.get("InstalledVersion") in policy["versions"]
                    and item.get("Severity") == "HIGH"
                    and advisory in policy["trivy_advisories"]):
                accepted.append(advisory)
            else:
                problems.append(f"{result.get('Target')}: {advisory}")
        for key in ("Secrets", "Misconfigurations"):
            for item in result.get(key) or []:
                if item.get("Severity") in {"HIGH", "CRITICAL"} and item.get("Status", "FAIL") == "FAIL":
                    problems.append(f"{key}: {item.get('ID') or item.get('RuleID')}")
    return problems, accepted


def main():
    policy = json.loads((ROOT / ".github/build-security-exception.json").read_text())
    today = datetime.datetime.now(datetime.timezone.utc).date()
    if sys.argv[1] == "npm":
        audit = subprocess.run(["npm", "audit", "--json"], cwd=ROOT, capture_output=True, text=True)
        if audit.returncode not in (0, 1):
            raise ValueError(f"npm audit failed with exit code {audit.returncode}")
        report = json.loads(audit.stdout)
        Path(sys.argv[2]).write_text(audit.stdout)
        lock = json.loads((ROOT / "package-lock.json").read_text())
        problems, accepted = npm_gate(report, lock, policy, today)
    elif sys.argv[1] == "trivy":
        problems, accepted = trivy_gate(json.loads(Path(sys.argv[2]).read_text()), policy, today)
    else:
        raise ValueError("Expected npm or trivy")
    for item in accepted:
        print(f"TEMPORARY BUILD EXCEPTION until {policy['expires']}: {item}")
    for item in problems:
        print(f"BLOCKED: {item}")
    print(f"Source audit: {len(problems)} blocking findings; {len(accepted)} temporary exceptions")
    return int(bool(problems))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, KeyError, OSError, IndexError) as error:
        print(f"Source audit failed: {error}", file=sys.stderr)
        sys.exit(2)

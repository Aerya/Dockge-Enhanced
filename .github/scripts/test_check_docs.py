"""Regression checks for declared documentation language coverage."""
import contextlib
import importlib.util
import io
import pathlib
import unittest
from unittest.mock import patch


SCRIPT = pathlib.Path(__file__).with_name("check_docs.py")
SPEC = importlib.util.spec_from_file_location("check_docs", SCRIPT)
checker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(checker)
ROOT = SCRIPT.resolve().parents[2]
MARKER = " <!-- docs-scope: update-workflows -->"


class DocumentationScopesTest(unittest.TestCase):
    def run_check(self, overrides=None):
        overrides = overrides or {}
        checker.errors.clear()

        def read(path):
            return overrides.get(path, (ROOT / path).read_text(encoding="utf-8"))

        with patch.object(checker, "read", side_effect=read), contextlib.redirect_stdout(io.StringIO()):
            status = checker.main()
        return status, "\n".join(checker.errors)

    def text(self, path):
        return (ROOT / path).read_text(encoding="utf-8")

    def test_declared_three_language_feature_passes(self):
        self.assertEqual(self.run_check(), (0, ""))

    def test_unrelated_spanish_catalogue_omission_still_fails(self):
        path = "README.es-ES.md"
        lines = self.text(path).splitlines(keepends=True)
        del lines[next(i for i, line in enumerate(lines) if line.startswith("- "))]
        status, errors = self.run_check({path: "".join(lines)})
        self.assertEqual(status, 1)
        self.assertIn(f"{path}: differs", errors)

    def test_unrelated_changelog_entry_on_scoped_date_still_fails(self):
        path = "CHANGELOG.es-ES.md"
        text = self.text(path).replace("\n", "\n\n**2026-11-29 — Extra entry** — Unrelated.\n", 1)
        status, errors = self.run_check({path: text})
        self.assertEqual(status, 1)
        self.assertIn(f"{path}: 2026-11-29: 1 entries", errors)

    def test_required_french_entry_cannot_be_omitted(self):
        path = "README.fr.md"
        text = "\n".join(line for line in self.text(path).splitlines() if MARKER not in line)
        status, errors = self.run_check({path: text})
        self.assertEqual(status, 1)
        self.assertIn("scope update-workflows: expected 1 entry, found 0", errors)

    def test_duplicate_scoped_entry_fails(self):
        path = "CHANGELOG.md"
        entry = next(line for line in self.text(path).splitlines() if MARKER in line)
        status, errors = self.run_check({path: self.text(path).replace(entry, entry + "\n\n" + entry)})
        self.assertEqual(status, 1)
        self.assertIn("expected 1 entry, found 2", errors)

    def test_scope_does_not_suppress_broken_links(self):
        path = "README.de.md"
        status, errors = self.run_check({path: self.text(path).replace("docs/update-workflows.de.md", "docs/missing-workflow.de.md")})
        self.assertEqual(status, 1)
        self.assertIn("broken link", errors)
        self.assertIn("must link to docs/update-workflows.de.md", errors)

    def test_undeclared_scope_fails(self):
        path = "README.md"
        status, errors = self.run_check({path: self.text(path).replace(MARKER, " <!-- docs-scope: unknown-feature -->")})
        self.assertEqual(status, 1)
        self.assertIn("unknown documentation scope unknown-feature", errors)

    def test_misplaced_marker_fails(self):
        path = "README.md"
        status, errors = self.run_check({path: self.text(path) + "\n" + MARKER + "\n"})
        self.assertEqual(status, 1)
        self.assertIn("scope markers are only allowed", errors)

    def test_changelog_date_order_is_still_checked(self):
        path = "CHANGELOG.md"
        text = self.text(path)
        entry = next(line for line in text.splitlines() if MARKER in line)
        text = text.replace(entry, "") + "\n" + entry + "\n"
        status, errors = self.run_check({path: text})
        self.assertEqual(status, 1)
        self.assertIn("keep newest first", errors)

    def test_scope_cannot_appear_in_undeclared_language(self):
        path = "README.es-ES.md"
        text = self.text(path)
        line = next(line for line in text.splitlines() if line.startswith("- "))
        text = text.replace(line, line + " [Workflow](docs/update-workflows.md)." + MARKER, 1)
        status, errors = self.run_check({path: text})
        self.assertEqual(status, 1)
        self.assertIn("scope update-workflows is not declared for es", errors)


if __name__ == "__main__":
    unittest.main()

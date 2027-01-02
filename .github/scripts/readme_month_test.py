import tempfile
import unittest
from datetime import date
from pathlib import Path

from readme_month import CHANGELOG, HEADER, README, parse_month, rollover, update


DECEMBER = {
    "en": "December 2026", "fr": "Décembre 2026", "de": "Dezember 2026",
    "es": "Diciembre de 2026", "zh": "2026 年 12 月", "ru": "Декабрь 2026",
}
JANUARY = {
    "en": "January 2027", "fr": "Janvier 2027", "de": "Januar 2027",
    "es": "Enero de 2027", "zh": "2027 年 1 月", "ru": "Январь 2027",
}


def fixture(lang):
    return (
        "## Features\n\n## Updates\n\n<details>\n<summary>Updates</summary>\n\n"
        f"<details open>\n<summary><strong>🆕 {DECEMBER[lang]}</strong></summary>\n\n"
        f"**Entry** - Keep this.\n\n</details>\n\n[History]({CHANGELOG[lang]})\n\n</details>\n\n"
        "## Catalogue\n\n<details open>\n<summary><strong>Other</strong></summary>\n\n</details>\n"
    )


class ReadmeMonthTest(unittest.TestCase):
    def test_new_year_and_repeat(self):
        for lang in README:
            with self.subTest(lang=lang):
                original = fixture(lang)
                active = f"<details open>\n<summary><strong>🆕 {JANUARY[lang]}</strong></summary>"
                expected = original.replace("<details open>", active + "\n\n</details>\n\n<details>", 1)
                expected = expected.replace("🆕 " + DECEMBER[lang], DECEMBER[lang])
                result, _ = update(original, lang, date(2027, 1, 1))
                self.assertEqual(result, expected)
                self.assertEqual(update(result, lang, date(2027, 1, 1))[0], result)

    def test_existing_month_keeps_entries_and_corrects_flags(self):
        current = date(2027, 2, 1)
        damaged = fixture("fr").replace("<details open>", (
            "<details>\n<summary><strong>Février 2027</strong></summary>\n\n"
            "**Nouveauté** - Texte.\n\n</details>\n\n<details open>"
        ), 1)
        fixed, months = update(damaged, "fr", current)
        self.assertEqual(months, [current, date(2026, 12, 1)])
        self.assertEqual(fixed.count("🆕"), 1)
        self.assertIn("<details open>\n<summary><strong>🆕 Février 2027</strong></summary>\n\n**Nouveauté**", fixed)
        self.assertIn("<details>\n<summary><strong>Décembre 2026</strong></summary>", fixed)

    def test_all_locales_for_twelve_months_on_real_readmes(self):
        for lang, name in README.items():
            text = (Path(__file__).resolve().parents[2] / name).read_text(encoding="utf-8")
            year = parse_month(lang, HEADER.search(text)[1]).year + 1
            for i in range(1, 13):
                month = date(year, i, 1)
                text, months = update(text, lang, month)
                self.assertEqual(months[0], month)
                self.assertEqual(update(text, lang, month)[0], text)

    def test_refuse_duplicate_or_damaged_blocks(self):
        broken = fixture("en").replace("🆕 ", "")
        with self.assertRaises(ValueError):
            update(broken.replace("<details open>", "<details foo>"), "en", date(2027, 1, 1))
        current, _ = update(broken, "en", date(2027, 1, 1))
        with self.assertRaises(ValueError):
            update(current.replace(JANUARY["en"], DECEMBER["en"]), "en", date(2027, 1, 1))

    def test_catch_up_partial_rollover_and_fail_before_writing(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for lang, name in README.items():
                (root / name).write_text(fixture(lang), encoding="utf-8")
            first, last = root / README["en"], root / README["ru"]
            january = date(2027, 1, 1)
            first.write_text(update(fixture("en"), "en", january)[0], encoding="utf-8")

            def snapshot():
                return {name: (root / name).read_bytes() for name in README.values()}

            for title in ("Unknown", "Май 2029", "Май 2026"):
                last.write_text(fixture("ru").replace(DECEMBER["ru"], title), encoding="utf-8")
                before = snapshot()
                with self.assertRaises(ValueError):
                    rollover(root, january)
                self.assertEqual(snapshot(), before)
            last.write_text(fixture("ru"), encoding="utf-8")
            rollover(root, date(2027, 1, 31))
            for lang, name in README.items():
                self.assertEqual((root / name).read_text(encoding="utf-8"), update(fixture(lang), lang, january)[0])

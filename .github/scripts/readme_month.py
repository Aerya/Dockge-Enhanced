"""Keep only the current UTC month open in the six README update sections."""
import argparse
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from check_docs import CHANGELOG, README

MONTHS = {
    "en": "January February March April May June July August September October November December",
    "fr": "Janvier Février Mars Avril Mai Juin Juillet Août Septembre Octobre Novembre Décembre",
    "de": "Januar Februar März April Mai Juni Juli August September Oktober November Dezember",
    "es": "Enero Febrero Marzo Abril Mayo Junio Julio Agosto Septiembre Octubre Noviembre Diciembre",
    "ru": "Январь Февраль Март Апрель Май Июнь Июль Август Сентябрь Октябрь Ноябрь Декабрь",
}
HEADER = re.compile(
    r"^<details(?: open)?>\n<summary><strong>(?:🆕 )?([^<\n]+)</strong></summary>$", re.M
)


def label(lang, month):
    if lang == "zh":
        return f"{month.year} 年 {month.month} 月"
    name = MONTHS[lang].split()[month.month - 1]
    return f"{name} de {month.year}" if lang == "es" else f"{name} {month.year}"


def parse_month(lang, title):
    year = re.search(r"\b[0-9]{4}\b", title)
    if year:
        for i in range(1, 13):
            candidate = date(int(year[0]), i, 1)
            if label(lang, candidate) == title:
                return candidate
    raise ValueError(f"{README[lang]}: unrecognized month {title!r}")


def update(text, lang, current):
    # Same section boundaries as check_docs. Do not edit the catalogue or the outer toggle.
    intro, features, latest, rest = re.split(r"(?m)(?=^## )", text, maxsplit=3)
    titles = HEADER.findall(latest)
    if (not titles or latest.count("<details") != len(titles) + 1
            or latest.count("</details>") != len(titles) + 1
            or f"]({CHANGELOG[lang]})" not in latest):
        raise ValueError(f"{README[lang]}: malformed monthly blocks")
    months = [parse_month(lang, title) for title in titles]
    if months != sorted(set(months), reverse=True) or months[0] > current:
        raise ValueError(f"{README[lang]}: duplicate, unordered or future month")

    title = label(lang, current)
    active = f"<details open>\n<summary><strong>🆕 {title}</strong></summary>"

    def header(match):
        if match[1] == title:
            return active
        return f"<details>\n<summary><strong>{match[1]}</strong></summary>"

    latest = HEADER.sub(header, latest)
    if months[0] != current:
        months.insert(0, current)
        start = HEADER.search(latest).start()
        block = f"{active}\n\n</details>\n\n"
        latest = latest[:start] + block + latest[start:]
    return intro + features + latest + rest, months


def rollover(root, today):
    current = today.replace(day=1)
    changes = {}
    calendars = {}
    for lang, filename in README.items():
        path = root / filename
        text = path.read_bytes().decode("utf-8")
        updated, calendars[lang] = update(text, lang, current)
        if updated != text:
            changes[path] = updated
    if any(months != calendars["en"] for months in calendars.values()):
        raise ValueError("Inconsistent README month histories")
    for path, updated in changes.items():
        path.write_bytes(updated.encode("utf-8"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preview-next", action="store_true", help="Prepare next month in a disposable checkout")
    utc_today = datetime.now(timezone.utc).date()
    if parser.parse_args().preview_next:
        utc_today = utc_today.replace(day=1) + timedelta(days=31)
    rollover(Path(__file__).resolve().parents[2], utc_today)
    print(utc_today.strftime("%Y-%m"))

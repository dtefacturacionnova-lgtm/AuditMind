"""Lectura de montos y fechas de los archivos que sube el auditor, para todos los motores CAATs.

Formato de El Salvador: coma de miles, punto decimal («1,234.56») y fechas día/mes/año. La regla de oro: lo que no se pueda interpretar con
seguridad NO se convierte en cero ni se adivina; queda fuera de sumas y pruebas (NaN / NaT) y se avisa en `data_warnings`. Si en una columna
indispensable lo ilegible pasa de `MAX_UNREADABLE_RATIO`, el análisis no se ejecuta (ValueError → 422).

Los números y fechas reales (Excel) y las fechas ISO (AAAA-MM-DD) se respetan tal cual.
"""
import math
import numbers
import re
from datetime import date, datetime
from typing import Any

import numpy as np
import pandas as pd

# Proporción de valores ilegibles (sobre las celdas con algo escrito) a partir de la cual una columna indispensable bloquea el análisis
MAX_UNREADABLE_RATIO = 0.20

UNREADABLE = object()

_BLANKS = {"", "-", "–", "—", "nan", "nat", "none", "null"}
_SYMBOL = re.compile(r"^(?:us\$|usd|\$)\s*|\s*(?:us\$|usd|\$)$", re.IGNORECASE)
_AMOUNT = re.compile(r"(?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+|\d+(?:\.\d+)?[eE]\+?\d{1,2}")
# Señales de que la columna viene con coma decimal («1.234,56» o «12,50»): entonces «1.234» o «1,234» dejan de ser seguros
_DECIMAL_COMMA = re.compile(r"\d\.\d{3},\d|^[^.,]*\d,\d{1,2}(?!\d)[^.,]*$")
_AMBIGUOUS_WITH_DECIMAL_COMMA = re.compile(r"^[^,]*\d\.\d{3}(?!\d)[^,]*$|^[^.]*\d,\d{3}(?!\d)[^.]*$")

_TIME = r"(?:(?:\s*[T,]\s*|\s+)(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:\s*([ap])\.?\s*m\.?)?(?:\s*(?:Z|[+-]\d{2}:?\d{2}))?)?"
_ISO_DATE = re.compile(r"(\d{4})([-/])(\d{1,2})\2(\d{1,2})" + _TIME, re.IGNORECASE)
_NUMERIC_DATE = re.compile(r"(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})" + _TIME, re.IGNORECASE)
_TEXT_DATE = re.compile(r"(\d{1,2})(?:\s*[-/]\s*|\s+(?:de\s+)?)([a-z]+)\.?(?:\s*[-/]\s*|\s+(?:del?\s+)?)(\d{4}|\d{2})" + _TIME, re.IGNORECASE)
_ENGLISH_DATE = re.compile(r"([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})" + _TIME, re.IGNORECASE)
_COMPACT_DATE = re.compile(r"((?:19|20)\d{2})(\d{2})(\d{2})")

_MONTHS = {
    name: number
    for number, names in enumerate([
        ("ene", "enero", "jan", "january"), ("feb", "febrero", "february"), ("mar", "marzo", "march"), ("abr", "abril", "apr", "april"),
        ("may", "mayo"), ("jun", "junio", "june"), ("jul", "julio", "july"), ("ago", "agosto", "aug", "august"),
        ("sep", "sept", "set", "septiembre", "setiembre", "september"), ("oct", "octubre", "october"),
        ("nov", "noviembre", "november"), ("dic", "diciembre", "dec", "december"),
    ], start=1)
    for name in names
}


def _is_missing(value: Any) -> bool:
    if value is None:
        return True
    try:
        return bool(pd.isna(value))
    except (TypeError, ValueError):   # listas, diccionarios
        return False


def _clean_text(value: Any) -> str:
    return str(value).replace("\u00a0", " ").replace("\u202f", " ").replace("−", "-").strip()


def parse_amount(value: Any) -> Any:
    """float si se entiende; None si la celda está vacía; UNREADABLE si hay algo que no se puede leer con seguridad."""
    if _is_missing(value):
        return None
    if isinstance(value, (bool, np.bool_, date)):
        return UNREADABLE
    if isinstance(value, numbers.Number):
        number = float(value)
        return number if math.isfinite(number) else UNREADABLE

    text = _clean_text(value)
    if text.lower() in _BLANKS:
        return None
    text = _SYMBOL.sub("", text).strip()
    negative = False
    if text.startswith("(") and text.endswith(")"):
        negative, text = True, _SYMBOL.sub("", text[1:-1].strip()).strip()
    if text.startswith(("-", "+")) or text.endswith("-"):
        minus = text.startswith("-") or text.endswith("-")
        if negative and minus:
            return UNREADABLE
        negative = negative or minus
        text = text[1:] if text.startswith(("-", "+")) else text[:-1]
        text = _SYMBOL.sub("", text.strip()).strip()
    if text.lower() in _BLANKS:   # «$ -»: así exporta Excel el cero en formato contable
        return None
    if not _AMOUNT.fullmatch(text):
        return UNREADABLE
    number = float(text.replace(",", ""))
    return -number if negative else number


def _build_date(year: int, month: int, day: int, hour: str | None, minute: str | None, second: str | None, ampm: str | None) -> Any:
    if year < 100:
        year += 2000 if year <= 69 else 1900
    if not 1900 <= year <= 2100:
        return UNREADABLE
    h = int(hour or 0)
    if ampm:
        h = h % 12 + (12 if ampm.lower() == "p" else 0)
    try:
        return datetime(year, month, day, h, int(minute or 0), int(second or 0))
    except ValueError:
        return UNREADABLE


def parse_date(value: Any, order: str = "dmy") -> Any:
    """datetime si se entiende; None si la celda está vacía; UNREADABLE si no. `order` solo afecta a las fechas numéricas sin año delante."""
    if _is_missing(value):
        return None
    if isinstance(value, datetime):
        return value.replace(tzinfo=None)
    if isinstance(value, date):
        return datetime(value.year, value.month, value.day)
    if isinstance(value, (bool, np.bool_)):
        return UNREADABLE
    if isinstance(value, numbers.Number):
        # Solo AAAAMMDD; un número suelto (p. ej. el serial de Excel 45000) no se adivina
        number = float(value)
        if not number.is_integer():
            return UNREADABLE
        value = str(int(number))

    text = _clean_text(value)
    if text.lower() in _BLANKS:
        return None
    if m := _ISO_DATE.fullmatch(text):
        return _build_date(int(m[1]), int(m[3]), int(m[4]), m[5], m[6], m[7], m[8])
    if m := _NUMERIC_DATE.fullmatch(text):
        day, month = (int(m[3]), int(m[1])) if order == "mdy" else (int(m[1]), int(m[3]))
        return _build_date(int(m[4]), month, day, m[5], m[6], m[7], m[8])
    if (m := _TEXT_DATE.fullmatch(text)) and m[2].lower() in _MONTHS:
        return _build_date(int(m[3]), _MONTHS[m[2].lower()], int(m[1]), m[4], m[5], m[6], m[7])
    if (m := _ENGLISH_DATE.fullmatch(text)) and m[1].lower() in _MONTHS:
        return _build_date(int(m[3]), _MONTHS[m[1].lower()], int(m[2]), m[4], m[5], m[6], m[7])
    if m := _COMPACT_DATE.fullmatch(text):
        return _build_date(int(m[1]), int(m[2]), int(m[3]), None, None, None, None)
    return UNREADABLE


def parse_closing_date(value: str | None) -> pd.Timestamp | None:
    """Fecha de cierre que indica el auditor. None si no la indicó; ValueError si no es una fecha."""
    parsed = parse_date(value)
    if parsed is None:
        return None
    if parsed is UNREADABLE:
        raise ValueError(f"La fecha de cierre del período «{value}» no es una fecha válida (use AAAA-MM-DD)")
    return pd.Timestamp(parsed).normalize()


def format_date(value: pd.Timestamp) -> str:
    return value.strftime("%d/%m/%Y")


def _examples(raw: list, parsed: list) -> str:
    found = [f"«{str(v)[:30]}» en el registro {i + 1}" for i, (v, p) in enumerate(zip(raw, parsed)) if p is UNREADABLE]
    return ", ".join(found[:3])


class DataQuality:
    """Lee las columnas de un análisis y junta los avisos de lo que no se pudo leer."""

    def __init__(self) -> None:
        self.warnings: list[str] = []

    def add(self, message: str) -> None:
        self.warnings.append(message)

    def _block_if_too_many(self, column: str, kind: str, raw: list, parsed: list, help_text: str) -> None:
        unreadable = sum(1 for p in parsed if p is UNREADABLE)
        filled = sum(1 for p in parsed if p is not None)
        if unreadable and unreadable / filled > MAX_UNREADABLE_RATIO:
            raise ValueError(
                f"No se ejecutó el análisis: {unreadable} de {filled} valores de la columna «{column}» no se pudieron leer como {kind} "
                f"({_examples(raw, parsed)}). {help_text}"
            )

    def amounts(
        self, df: pd.DataFrame, column: str, *, required: bool = False, blank: float = 0.0, kind: str = "monto",
    ) -> pd.Series:
        """Columna numérica. Vacío → `blank` (se avisa); ilegible → NaN (se avisa). Columna ausente: error si es indispensable."""
        if column not in df.columns:
            if required:
                raise ValueError(f"Falta la columna de {kind} «{column}»: indique qué columna del archivo corresponde a ese campo")
            return pd.Series(blank, index=df.index, dtype=float)
        raw = df[column].tolist()
        parsed = [parse_amount(v) for v in raw]
        if any(isinstance(v, str) and _DECIMAL_COMMA.search(_clean_text(v)) for v in raw):
            parsed = [
                UNREADABLE if isinstance(v, str) and _AMBIGUOUS_WITH_DECIMAL_COMMA.search(_clean_text(v)) else p
                for v, p in zip(raw, parsed)
            ]
        if required:
            self._block_if_too_many(column, kind, raw, parsed, "Use punto para los decimales y coma para los miles (por ejemplo 1,234.56).")

        unreadable = sum(1 for p in parsed if p is UNREADABLE)
        if unreadable:
            self.add(f"«{column}»: {unreadable} valor(es) no se pudieron leer como {kind} y quedaron fuera de las sumas y pruebas "
                     f"que usan esa columna ({_examples(raw, parsed)}).")
        empty = sum(1 for p in parsed if p is None)
        if empty:
            treatment = "se tomaron como 0" if blank == 0 else "no se evaluaron con esa columna"
            self.add(f"«{column}»: {empty} registro(s) sin {kind}; {treatment}.")

        values = [np.nan if p is UNREADABLE else blank if p is None else p for p in parsed]
        return pd.Series(values, index=df.index, dtype=float)

    def dates(self, df: pd.DataFrame, column: str, *, required: bool = False) -> pd.Series:
        """Columna de fechas, día/mes/año salvo que la propia columna demuestre que es mes/día. Vacío o ilegible → NaT."""
        if column not in df.columns:
            return pd.Series(pd.NaT, index=df.index, dtype="datetime64[ns]")
        raw = df[column].tolist()

        matches = [m for v in raw if isinstance(v, str) and (m := _NUMERIC_DATE.fullmatch(_clean_text(v)))]
        day_first = next((m[0] for m in matches if int(m[1]) > 12), None)
        month_first = next((m[0] for m in matches if int(m[3]) > 12), None)
        order = "mdy" if month_first and not day_first else "dmy"
        if order == "mdy":
            self.add(f"«{column}»: las fechas parecen venir como mes/día/año (p. ej. «{month_first}»); así se leyó toda la columna. "
                     f"Verifíquelo.")
        elif month_first and day_first:
            self.add(f"«{column}»: mezcla día/mes y mes/día (p. ej. «{day_first}» y «{month_first}»); se leyó como día/mes/año. "
                     f"Revise el archivo: las fechas con día y mes hasta 12 podrían estar invertidas.")

        parsed = [parse_date(v, order) for v in raw]
        if order == "dmy" and month_first:
            parsed = [UNREADABLE if isinstance(v, str) and (m := _NUMERIC_DATE.fullmatch(_clean_text(v))) and int(m[3]) > 12 else p
                      for v, p in zip(raw, parsed)]
        if required:
            self._block_if_too_many(column, "fecha", raw, parsed, "Use día/mes/año (31/12/2025) o AAAA-MM-DD.")

        unreadable = sum(1 for p in parsed if p is UNREADABLE)
        if unreadable:
            self.add(f"«{column}»: {unreadable} fecha(s) no se pudieron leer y no entran en las pruebas que dependen de esa fecha "
                     f"({_examples(raw, parsed)}).")
        empty = sum(1 for p in parsed if p is None)
        if required and empty:
            self.add(f"«{column}»: {empty} registro(s) sin fecha; no entran en las pruebas que dependen de esa fecha.")

        values = [None if p is None or p is UNREADABLE else p for p in parsed]
        return pd.Series(values, index=df.index, dtype="datetime64[ns]")

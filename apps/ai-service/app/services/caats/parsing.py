"""Lectura de montos y fechas de los archivos que sube el auditor, para todos los motores CAATs.

Formato de El Salvador: coma de miles, punto decimal («1,234.56») y fechas día/mes/año. La regla de oro: lo que no se pueda interpretar con
seguridad NO se convierte en cero ni se adivina; queda fuera de sumas y pruebas (NaN / NaT) y se avisa en `data_warnings`. Si en una columna
indispensable lo ilegible (y, en las de monto, también lo vacío) pasa de `MAX_UNREADABLE_RATIO`, el análisis no se ejecuta (ValueError → 422).
Si algún monto quedó fuera, o una celda indispensable venía vacía y se tomó como 0, el primer aviso dice que el resultado es PARCIAL.

Los números y fechas reales (Excel) y las fechas ISO (AAAA-MM-DD) se respetan tal cual.
"""
import math
import numbers
import re
import unicodedata
from datetime import date, datetime
from typing import Any

import numpy as np
import pandas as pd

# Proporción de valores ilegibles o vacíos a partir de la cual una columna indispensable bloquea el análisis
MAX_UNREADABLE_RATIO = 0.20

PARTIAL_PREFIX = "RESULTADO PARCIAL"
PARTIAL_NOTICE = (f"{PARTIAL_PREFIX}: hay montos que quedaron fuera o celdas indispensables vacías; no lo lea como el análisis completo del "
                  "archivo. Vea el detalle en los avisos.")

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

# «1.100» escrito como texto: con punto decimal es 1.10, pero puede ser mil cien escrito con punto de miles. Solo se avisa.
_THREE_DECIMALS = re.compile(r"(?<![\d.,])[1-9]\d{0,2}\.\d{3}(?![\d.,])")

# Archivos con débito y crédito en columnas separadas: en cada fila una de las dos viene vacía por diseño
_DEBIT_NAME = re.compile(r"(?<![a-z])(?:debe|debitos?|debits?|cargos?)(?![a-z])")
_CREDIT_NAME = re.compile(r"(?<![a-z])(?:haber|creditos?|credits?|abonos?)(?![a-z])")

# Columnas numéricas que no son importes: nunca se toman como «la otra columna» de un monto vacío
_NOT_AN_AMOUNT = re.compile(r"cuenta|codigo|num|nit|dui|nrc|documento|factura|partida|ref|anio|mes|periodo|cantidad|telefono|"
                            r"(?<![a-z])(?:id|no)(?![a-z])")

# Para Benford: monedas de la región antes o después del número, y columnas completas escritas con coma decimal
_CURRENCIES = r"(?:us\$|c\$|rd\$|\$|q\.?|l\.?|₡|€|£|b/\.|usd|eur|gtq|hnl|nio|crc|mxn)"
_CURRENCY_BEFORE = re.compile(rf"^([(\-+]*)\s*{_CURRENCIES}\s*(?=[\d(\-.])", re.IGNORECASE)
_CURRENCY_AFTER = re.compile(rf"(?<=[\d)])\s*{_CURRENCIES}(\)?)$", re.IGNORECASE)
_COMMA_STYLE = re.compile(r"[(\-]?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?[)\-]?")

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


def has_three_decimals(value: Any) -> bool:
    """Texto como «1.100» o «$ 12.345»: tres dígitos después del punto y sin coma."""
    return isinstance(value, str) and "," not in value and bool(_THREE_DECIMALS.search(value))


def _opposite_side(column: str) -> re.Pattern | None:
    name = unicodedata.normalize("NFD", str(column).lower()).encode("ascii", "ignore").decode()
    debit, credit = bool(_DEBIT_NAME.search(name)), bool(_CREDIT_NAME.search(name))
    if debit == credit:
        return None
    return _CREDIT_NAME if debit else _DEBIT_NAME


def _filled_on_opposite_side(df: pd.DataFrame, column: str) -> pd.Series:
    """Filas que traen un monto en la columna contraria (Haber si se analiza Debe, y al revés)."""
    filled = pd.Series(False, index=df.index)
    pattern = _opposite_side(column)
    if pattern is None:
        return filled
    for other in df.columns:
        name = unicodedata.normalize("NFD", str(other).lower()).encode("ascii", "ignore").decode()
        if other != column and not str(other).startswith("_") and pattern.search(name):
            filled |= df[other].map(lambda v: isinstance(parse_amount(v), float) and parse_amount(v) != 0)
    return filled


def _plain_name(column: Any) -> str:
    return unicodedata.normalize("NFD", str(column).lower()).encode("ascii", "ignore").decode()


def _has_amount(series: pd.Series) -> pd.Series:
    return series.map(lambda v: isinstance(parse_amount(v), float) and parse_amount(v) != 0)


def _filled_on_counterpart(df: pd.DataFrame, column: str, blank: pd.Series) -> pd.Series:
    """Filas vacías en `column` que traen el monto en una columna complementaria (Depósitos/Retiros, Ingresos/Egresos, DR/CR…):
    se reconoce porque la otra está llena casi siempre que esta viene vacía y vacía casi siempre que esta viene llena."""
    filled = pd.Series(False, index=df.index)
    here = ~blank & _has_amount(df[column])
    for other in df.columns:
        if other == column or str(other).startswith("_") or _NOT_AN_AMOUNT.search(_plain_name(other)):
            continue
        amounts = _has_amount(df[other])
        if amounts[blank].mean() < 0.9 or (here.any() and amounts[here].mean() > 0.1):
            continue
        filled |= blank & amounts
    return filled


def _title_rows(df: pd.DataFrame, blank: pd.Series) -> pd.Series:
    """Filas de título o subtotal de un mayor: sin monto y con muy pocas celdas frente a las filas que sí lo traen."""
    cells = df[[c for c in df.columns if not str(c).startswith("_")]]
    filled = cells.apply(lambda row: sum(not _is_missing(v) and not (isinstance(v, str) and not v.strip()) for v in row), axis=1)
    usual = filled[~blank].median() if (~blank).any() else 0
    if not usual >= 3:
        return pd.Series(False, index=df.index)
    return blank & (filled <= max(1, usual // 2))


def adapt_amounts(values: list) -> tuple[list, str | None]:
    """Quita el símbolo de la moneda y, si toda la columna usa coma decimal («1.234,56»), la convierte. Devuelve el aviso, si hay."""
    cleaned = []
    for value in values:
        if isinstance(value, str):
            value = _CURRENCY_AFTER.sub(r"\1", _CURRENCY_BEFORE.sub(r"\1", _clean_text(value))).strip()
        cleaned.append(value)
    written = [v for v in cleaned if isinstance(v, str) and any(ch.isdigit() for ch in v)]
    decimals = [v for v in written if re.search(r",\d{1,2}[)\-]?$", v)]
    if not decimals or not all(_COMMA_STYLE.fullmatch(v) for v in written):
        return cleaned, None
    converted = [v.replace(".", "").replace(",", ".") if isinstance(v, str) and _COMMA_STYLE.fullmatch(v) else v for v in cleaned]
    return converted, (f"La columna está escrita con coma decimal y así se leyó (p. ej. «{decimals[0][:30]}»). "
                       "Verifíquelo.")


def empty_rows(df: pd.DataFrame) -> pd.Series:
    """Filas sin nada escrito (p. ej. «,,,» al final de un CSV): no son registros a los que les falte el monto."""
    original = df[[c for c in df.columns if not str(c).startswith("_")]]
    return original.apply(lambda row: all(_is_missing(v) or (isinstance(v, str) and not v.strip()) for v in row), axis=1)


# Textos que se escriben para llenar una celda obligatoria: no identifican a nadie, así que dos registros que los repiten no comparten nada
_FILLERS = {
    "efectivo", "enefectivo", "pagoenefectivo", "cash", "cheque", "pagoconcheque", "notiene", "sintener", "noposee", "noregistra",
    "pendiente", "pordefinir", "porconfirmar", "sn", "na", "nd", "nodisponible", "noaplica", "ninguno", "ninguna",
    "sincuenta", "sinnit", "sindato", "sindatos", "sininformacion", "sindireccion", "vacio", "null", "none", "nan", "nat",
}


def identity_key(value: Any) -> str:
    """Clave para comparar NIT, cuentas y direcciones: sin tildes, espacios ni guiones («123-456» = «123456»).
    Vacía si la celda está vacía o trae un texto de relleno («EFECTIVO», «NO TIENE», «S/N», solo ceros o solo X)."""
    if _is_missing(value):
        return ""
    if isinstance(value, float) and value.is_integer():   # Excel entrega una cuenta como 123456.0
        value = int(value)
    normalized = unicodedata.normalize("NFD", str(value).strip().lower())
    key = "".join(c for c in normalized if c.isalnum())
    if key in _FILLERS or (key and set(key) <= {"0"}) or (len(key) >= 2 and set(key) == {"x"}):
        return ""
    return key


_HOUR = re.compile(r"(?<![\d:])([01]?\d|2[0-3])(?::|h)([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?(?:\s*([ap])\.?\s*m\b\.?)?", re.IGNORECASE)
_SERIAL = re.compile(r"\d+\.\d+|0?\.\d+")


def parse_hour(value: Any) -> Any:
    """Hora del día (0-23); None si la celda está vacía; UNREADABLE si lo escrito no trae una hora (p. ej. una fecha sola).
    Acepta «22:30», «10:30 p. m.», una fecha con hora y el número de Excel (45000.9375 = 22:30)."""
    if _is_missing(value):
        return None
    if isinstance(value, datetime):
        return value.hour
    if isinstance(value, (bool, np.bool_, date)):
        return UNREADABLE
    text = _clean_text(value)
    if text.lower() in _BLANKS:
        return None
    if isinstance(value, numbers.Number) or _SERIAL.fullmatch(text):
        fraction = float(text) % 1
        return int(fraction * 24 + 1e-6) % 24 if fraction > 0 else UNREADABLE   # un entero es una fecha o un número, no una hora
    m = _HOUR.search(text)
    if not m:
        return UNREADABLE
    hour = int(m[1])
    if m[3]:
        hour = hour % 12 + (12 if m[3].lower() == "p" else 0)
    return hour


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

    def mark_partial(self) -> None:
        """Antepone una sola vez el aviso de resultado parcial: es lo primero que debe leer el auditor."""
        if PARTIAL_NOTICE not in self.warnings:
            self.warnings.insert(0, PARTIAL_NOTICE)

    def _block_if_too_many(self, column: str, kind: str, raw: list, parsed: list, help_text: str, missing: int = 0) -> None:
        unreadable = sum(1 for p in parsed if p is UNREADABLE)
        total = sum(1 for p in parsed if p is not None) + missing
        bad = unreadable + missing
        if bad and bad / total > MAX_UNREADABLE_RATIO:
            problem = f"vienen vacíos o no se pudieron leer como {kind}" if missing else f"no se pudieron leer como {kind}"
            examples = _examples(raw, parsed)
            raise ValueError(
                f"No se ejecutó el análisis: {bad} de {total} valores de la columna «{column}» {problem}"
                f"{f' ({examples})' if examples else ''}. {help_text}"
            )

    def amounts(
        self, df: pd.DataFrame, column: str, *, required: bool = False, blank: float = 0.0, kind: str = "monto",
        blanks_count: bool = True,
    ) -> pd.Series:
        """Columna numérica. Vacío → `blank` (se avisa); ilegible → NaN (se avisa). Columna ausente: error si es indispensable.

        En una columna indispensable los vacíos cuentan para el bloqueo y marcan el resultado como parcial, salvo `blanks_count=False`
        (columnas que por naturaleza no aplican a todas las filas) y las filas sin nada escrito."""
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
        is_blank = pd.Series([p is None for p in parsed], index=df.index, dtype=bool)
        if is_blank.any():
            is_blank &= ~empty_rows(df)
        # Vacío aquí pero con monto en la columna contraria (débito/crédito): es el formato del archivo, no un dato que falte
        # (o en la columna complementaria) es el formato del archivo, no un dato que falte; tampoco las filas de título
        titles = _title_rows(df, is_blank) if required and is_blank.any() else pd.Series(False, index=df.index)
        is_blank &= ~titles
        other_side = is_blank & (_filled_on_opposite_side(df, column) | _filled_on_counterpart(df, column, is_blank)) \
            if is_blank.any() else is_blank
        missing = int((is_blank & ~other_side).sum()) if required and blanks_count else 0
        if required:
            help_text = ("Si el archivo trae filas de título o subtotales, quítelas; si los montos vienen en otra columna, elíjala."
                         if missing else "Use punto para los decimales y coma para los miles (por ejemplo 1,234.56).")
            self._block_if_too_many(column, kind, raw, parsed, help_text, missing)
        if titles.any():
            self.add(f"«{column}»: {int(titles.sum())} fila(s) sin {kind} y casi vacías se tomaron como títulos o subtotales.")

        three = [str(v).strip() for v, p in zip(raw, parsed) if isinstance(p, float) and has_three_decimals(v)]
        if three:
            self.add(f"«{column}»: {len(three)} valor(es) escritos con punto y exactamente 3 decimales; «{three[0][:30]}» se leyó como "
                     f"{parse_amount(three[0]):,.2f}. Si el punto separa los miles en el archivo, las cifras están mal leídas: "
                     f"corríjalo (1,100.00) y vuelva a ejecutar.")

        unreadable = sum(1 for p in parsed if p is UNREADABLE)
        if unreadable:
            self.add(f"«{column}»: {unreadable} valor(es) no se pudieron leer como {kind} y quedaron fuera de las sumas y pruebas "
                     f"que usan esa columna ({_examples(raw, parsed)}).")
        empty = sum(1 for p in parsed if p is None)
        if empty:
            treatment = "se tomaron como 0" if blank == 0 else "no se evaluaron con esa columna"
            self.add(f"«{column}»: {empty} registro(s) sin {kind}; {treatment}.")
        if other_side.any() and required:
            self.add(f"«{column}»: {int(other_side.sum())} de esos registros traen el monto en otra columna (la contraria); "
                     f"este análisis solo cubre «{column}».")
        if unreadable or (required and blanks_count and is_blank.any()):
            self.mark_partial()

        values = [np.nan if p is UNREADABLE else blank if p is None else p for p in parsed]
        return pd.Series(values, index=df.index, dtype=float)

    def identity_keys(self, df: pd.DataFrame, column: str) -> pd.Series:
        """Claves de NIT, cuenta o dirección (ver `identity_key`). Avisa de las celdas con texto de relleno, que se tratan como vacías."""
        keys = df[column].map(identity_key).astype(str)
        written = df[column].map(lambda v: not _is_missing(v) and str(v).strip().lower() not in _BLANKS)
        fillers = df[column][(keys == "") & written]
        if len(fillers):
            examples = ", ".join(f"«{str(v).strip()[:20]}»" for v in fillers.drop_duplicates().head(3))
            self.add(f"«{column}»: {len(fillers)} celda(s) con texto de relleno ({examples}) se trataron como vacías.")
        return keys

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

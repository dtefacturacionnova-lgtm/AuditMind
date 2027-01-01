"""Compara el contenido firmado de un DTE (el JWS lleva una copia del documento) con el documento recibido.

Alterar un monto en el JSON y dejar la firma original no rompe la forma de la firma: solo se nota comparando los dos contenidos.
No cuentan como alteración las diferencias de formato que introducen los sistemas al guardar o exportar: un número escrito como
texto, el redondeo a centavos, un campo nulo contra uno ausente, mayúsculas y espacios.
"""
import json
import re
import unicodedata
from typing import Any

from app.services.caats.dte_versions import ENVELOPE_KEYS

# Secciones que forman parte del documento: si aparecen en el recibido y no en lo firmado, se agregaron después
_SECTIONS = ("identificacion", "resumen", "emisor", "receptor", "cuerpoDocumento", "documentoRelacionado", "otrosDocumentos", "ventaTercero")
# Secciones informativas que muchas descargas omiten: que falten en el recibido no es una alteración
_OPTIONAL_SECTIONS = ("apendice", "extension")
_CENTS = 0.005 + 1e-9
_DECIMAL_TEXT = re.compile(r"-?\d+\.\d+")
MAX_DIFFERENCES = 50


def _is_empty(value: Any) -> bool:
    return value is None or value == [] or value == {} or (isinstance(value, str) and not value.strip())


def _number(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError, OverflowError):
        return None


def _text(value: Any) -> str:
    return " ".join(unicodedata.normalize("NFC", str(value)).split()).casefold()


def _same_value(signed: Any, received: Any) -> bool:
    both_text = isinstance(signed, str) and isinstance(received, str)
    # Dos textos se comparan como texto (un NIT «0614…» no es «614…»), salvo que los dos sean montos con decimales
    if not both_text or (_DECIMAL_TEXT.fullmatch(signed.strip()) and _DECIMAL_TEXT.fullmatch(received.strip())):
        a, b = _number(signed), _number(received)
        if a is not None and b is not None:
            return abs(a - b) <= _CENTS
    return _text(signed) == _text(received)


def _show(value: Any) -> str:
    if _is_empty(value):
        return "vacío"
    if isinstance(value, (dict, list)):
        return "con datos"
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return f"{value:,.2f}" if isinstance(value, float) else str(value)
    text = str(value)
    return text if len(text) <= 60 else text[:60] + "…"


def _compare(signed: Any, received: Any, path: str, out: list[str]) -> None:
    if len(out) >= MAX_DIFFERENCES or (_is_empty(signed) and _is_empty(received)):
        return
    if isinstance(signed, dict) and isinstance(received, dict):
        for key in [*signed, *(k for k in received if k not in signed)]:
            _compare(signed.get(key), received.get(key), f"{path}.{key}", out)
    elif isinstance(signed, list) and isinstance(received, list):
        if len(signed) != len(received):
            out.append(f"{path}: {len(signed)} elemento(s) firmado(s) contra {len(received)} recibido(s)")
            return
        for i, (a, b) in enumerate(zip(signed, received), 1):
            _compare(a, b, f"{path}[{i}]", out)
    elif isinstance(signed, (dict, list)) or isinstance(received, (dict, list)) or not _same_value(signed, received):
        out.append(f"{path}: {_show(signed)} (firmado) contra {_show(received)} (recibido)")


def signed_content_differences(payload: Any, dte: dict) -> list[str] | None:
    """Diferencias entre lo firmado y lo recibido. None si lo firmado no es un documento DTE y no hay con qué comparar."""
    if isinstance(payload, str):  # algunos firmadores guardan el documento como texto JSON dentro del contenido firmado
        try:
            payload = json.loads(payload)
        except ValueError:
            return None
    if not isinstance(payload, dict) or not isinstance(payload.get("identificacion"), dict):
        return None
    keys = [k for k in _SECTIONS if k in payload or k in dte]
    keys += [k for k in payload if k not in keys and k not in ENVELOPE_KEYS]
    out: list[str] = []
    for key in keys:
        if key in _OPTIONAL_SECTIONS and _is_empty(dte.get(key)):
            continue
        _compare(payload.get(key), dte.get(key), key, out)
    return out

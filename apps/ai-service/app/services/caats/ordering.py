"""Qué casos acompañan a un hallazgo: en pantalla, los de mayor monto; para el Excel de excepciones, todos y con su fila del archivo."""
from collections.abc import Sequence
from contextlib import contextmanager
from contextvars import ContextVar

import pandas as pd

ROW_KEY = "Fila del archivo"
# Tope por prueba del Excel de excepciones: con más casos no se da seguimiento uno a uno y la descarga pesaría demasiado. El Excel lo avisa.
MAX_EXCEPTIONS = 20_000

_all: ContextVar[bool] = ContextVar("caats_all_exceptions", default=False)
_rows: ContextVar[Sequence[int] | None] = ContextVar("caats_row_numbers", default=None)


@contextmanager
def all_exceptions(active: bool = True, row_numbers: Sequence[int] | None = None):
    """Mientras dura, los motores devuelven todas las excepciones. `row_numbers[i]` es la fila del archivo del registro `i`."""
    tokens = _all.set(active), _rows.set(row_numbers if active else None)
    try:
        yield
    finally:
        _all.reset(tokens[0])
        _rows.reset(tokens[1])


def shown(n: int = 10) -> int:
    """Cuántos casos devolver cuando en pantalla se muestran `n`."""
    return MAX_EXCEPTIONS if _all.get() else n


def file_row(position: int) -> dict:
    """La fila del archivo de un registro, lista para anteponerla; vacío si no se conoce."""
    numbers = _rows.get()
    return {ROW_KEY: numbers[position]} if numbers is not None else {}


def as_records(rows: pd.DataFrame) -> list[dict]:
    """Filas de la tabla analizada (conservan su índice original) como registros, con la fila del archivo si se conoce."""
    return [{**file_row(i), **r} for i, r in zip(rows.index, rows.to_dict("records"))]


def largest(rows: pd.DataFrame, column: str = "_amount", n: int = 10) -> pd.DataFrame:
    """Las `n` filas de mayor valor absoluto en `column` (todas, si se piden); las ilegibles quedan al final y los empates conservan su orden."""
    order = rows[column].abs().sort_values(ascending=False, kind="stable").index
    return rows.loc[order[:shown(n)]]

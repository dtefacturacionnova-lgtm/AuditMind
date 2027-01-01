"""Los casos que se muestran como muestra de un hallazgo son los de mayor monto, no los primeros del archivo."""

import pandas as pd


def largest(rows: pd.DataFrame, column: str = "_amount", n: int = 10) -> pd.DataFrame:
    """Las `n` filas de mayor valor absoluto en `column`; las ilegibles quedan al final y los empates conservan su orden."""
    order = rows[column].abs().sort_values(ascending=False, kind="stable").index
    return rows.loc[order[:n]]

"""La celda vacía de «¿Ganador?» no gana, y la muestra de un hallazgo trae los montos mayores."""

import unittest

import pandas as pd

from app.services.caats.bid_rigging_analysis import _is_winner
from app.services.caats.ordering import largest


class GanadorTests(unittest.TestCase):
    def test_vacio_y_nan_no_son_ganador(self):
        for valor in (None, float("nan"), "", "no", 0):
            self.assertFalse(_is_winner(valor), repr(valor))
        for valor in (1, 1.0, "SI", True):
            self.assertTrue(_is_winner(valor), repr(valor))


class MuestraTests(unittest.TestCase):
    def test_los_mayores_por_valor_absoluto_primero(self):
        filas = pd.DataFrame({"_amount": [10.0, None, -500.0, 200.0]})
        self.assertEqual(list(largest(filas, n=3).index), [2, 3, 0])


if __name__ == "__main__":
    unittest.main()

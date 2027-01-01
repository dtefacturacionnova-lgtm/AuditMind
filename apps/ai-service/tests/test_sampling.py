"""Muestreo de auditoría: tamaño de muestra MUS y por atributos, y selección (app/routers/sampling.py).

Casos de libro (AICPA, «Audit Sampling») para que los dos muestreos básicos de Nova-AudiTech tengan respaldo automático.
Correr desde apps/ai-service:  python -m unittest tests.test_sampling -v
"""
import math
import unittest

from fastapi import HTTPException

from app.routers.sampling import (
    AttributeRequest,
    MUSRequest,
    SelectionRequest,
    calculate_attribute,
    calculate_mus,
    select_sample,
)


class TamanoMuestraMUS(unittest.TestCase):
    def test_caso_de_libro_sin_error_esperado(self):
        # n = VL × FC / ET = 1,000,000 × 3.00 / 50,000 = 60 (95 % de confianza, sin error esperado)
        r = calculate_mus(MUSRequest(book_value=1_000_000, tolerable_misstatement=50_000, confidence_level=95))
        self.assertEqual(r.sample_size, 60)
        self.assertEqual(r.confidence_factor, 3.00)
        self.assertAlmostEqual(r.sampling_interval, 1_000_000 / 60, places=2)

    def test_factores_de_confianza_de_la_tabla(self):
        esperado = {99: 4.61, 95: 3.00, 90: 2.31, 80: 1.61, 75: 1.39, 70: 1.21}
        for nivel, fc in esperado.items():
            r = calculate_mus(MUSRequest(book_value=500_000, tolerable_misstatement=25_000, confidence_level=nivel))
            self.assertEqual(r.confidence_factor, fc, f"nivel {nivel}")
            self.assertEqual(r.sample_size, math.ceil(500_000 * fc / 25_000), f"nivel {nivel}")

    def test_mas_confianza_pide_mas_muestra(self):
        tamanos = [
            calculate_mus(MUSRequest(book_value=2_000_000, tolerable_misstatement=80_000, confidence_level=n)).sample_size
            for n in (70, 80, 90, 95, 99)
        ]
        self.assertEqual(tamanos, sorted(tamanos))
        self.assertEqual(len(set(tamanos)), 5)

    def test_error_esperado_agranda_la_muestra(self):
        base = calculate_mus(MUSRequest(book_value=1_000_000, tolerable_misstatement=50_000, confidence_level=95))
        con_error = calculate_mus(
            MUSRequest(book_value=1_000_000, tolerable_misstatement=50_000, expected_misstatement=10_000, confidence_level=95)
        )
        # n = 1,000,000 × 3 / (50,000 − 10,000 × 1.6) = 3,000,000 / 34,000 = 88.2 → 89
        self.assertEqual(con_error.sample_size, 89)
        self.assertGreater(con_error.sample_size, base.sample_size)

    def test_error_esperado_mayor_o_igual_al_tolerable_se_rechaza(self):
        with self.assertRaises(ValueError):
            MUSRequest(book_value=1_000_000, tolerable_misstatement=50_000, expected_misstatement=50_000)

    def test_error_esperado_con_factor_de_expansion_que_agota_la_materialidad(self):
        # 35,000 × 1.6 = 56,000 ≥ 50,000: no hay muestra posible
        with self.assertRaises(HTTPException) as ctx:
            calculate_mus(MUSRequest(book_value=1_000_000, tolerable_misstatement=50_000, expected_misstatement=35_000))
        self.assertEqual(ctx.exception.status_code, 400)

    def test_nivel_de_confianza_fuera_de_tabla_se_rechaza(self):
        with self.assertRaises(ValueError):
            MUSRequest(book_value=1_000_000, tolerable_misstatement=50_000, confidence_level=97)


class TamanoMuestraAtributos(unittest.TestCase):
    def test_casos_de_libro_sin_desviacion_esperada(self):
        # Tabla AICPA con desviación esperada 0: (confianza, tasa tolerable) -> tamaño
        casos = {(95, 5): 59, (95, 3): 99, (95, 1): 299, (90, 5): 45, (99, 5): 90, (95, 10): 29}
        for (conf, tasa), n in casos.items():
            r = calculate_attribute(AttributeRequest(tolerable_deviation_rate=tasa, confidence_level=conf))
            self.assertEqual(r.sample_size, n, f"confianza {conf} %, tolerable {tasa} %")

    def test_desviacion_esperada_agranda_la_muestra(self):
        base = calculate_attribute(AttributeRequest(tolerable_deviation_rate=5, confidence_level=95))
        con = calculate_attribute(AttributeRequest(tolerable_deviation_rate=5, expected_deviation_rate=1, confidence_level=95))
        self.assertGreater(con.sample_size, base.sample_size)

    def test_con_desviacion_esperada_coincide_con_la_tabla_exacta(self):
        casos = {(95, 5, 1): 93, (95, 5, 2): 181, (95, 5, 3): 361, (90, 5, 2): 132, (95, 0.5, 0): 598, (95, 5.5, 0): 53}
        for (conf, tasa, esperada), n in casos.items():
            r = calculate_attribute(AttributeRequest(tolerable_deviation_rate=tasa, expected_deviation_rate=esperada, confidence_level=conf))
            self.assertEqual(r.sample_size, n, f"confianza {conf} %, tolerable {tasa} %, esperada {esperada} %")

    def test_esperada_igual_o_mayor_que_la_tolerable_se_rechaza(self):
        for esperada in (5, 8):
            with self.assertRaises(HTTPException) as ctx:
                calculate_attribute(AttributeRequest(tolerable_deviation_rate=5, expected_deviation_rate=esperada))
            self.assertEqual(ctx.exception.status_code, 400)

    def test_poblacion_pequena_reduce_la_muestra(self):
        # Hipergeométrica sin desviaciones: P(0) con 45 de 100 y 5 casos = C(95,45)/C(100,45) = 4.6 %; con 44 pasa de 5 %.
        # Los mismos casos están en reliability-factor.spec.ts (API): el tamaño y la evaluación deben coincidir.
        for poblacion, tolerable, esperada, n in ((100, 5, 0, 45), (50, 5, 0, 31), (12, 10, 0, 9), (4, 5, 0, 4), (200, 5, 1, 78)):
            r = calculate_attribute(AttributeRequest(
                tolerable_deviation_rate=tolerable, expected_deviation_rate=esperada, confidence_level=95, population_size=poblacion))
            self.assertEqual(r.sample_size, n, f"población {poblacion}, tolerable {tolerable} %, esperada {esperada} %")

    def test_poblacion_grande_no_cambia_la_muestra(self):
        r = calculate_attribute(AttributeRequest(tolerable_deviation_rate=5, confidence_level=95, population_size=100_000))
        self.assertEqual(r.sample_size, 59)

    def test_tasa_tolerable_sobre_20_se_rechaza(self):
        with self.assertRaises(ValueError):
            AttributeRequest(tolerable_deviation_rate=25)


def _poblacion(valores):
    return [{"id": i, "monto": v} for i, v in enumerate(valores)]


class SeleccionMUS(unittest.TestCase):
    def _mus(self, valores, n, seed):
        return select_sample(
            SelectionRequest(records=_poblacion(valores), sample_size=n, selection_method="MUS", value_field="monto", seed=seed)
        )

    def test_intervalo_es_total_entre_n(self):
        r = self._mus([100] * 50, 10, seed=1)
        self.assertEqual(r.interval, 500.0)

    def test_misma_semilla_misma_seleccion(self):
        valores = [37, 912, 15, 440, 88, 1500, 60, 295, 710, 33, 120, 845, 19, 260, 505, 77]
        a = self._mus(valores, 5, seed=2026)
        b = self._mus(valores, 5, seed=2026)
        self.assertEqual([x["id"] for x in a.selected], [x["id"] for x in b.selected])
        self.assertEqual(a.seed_used, 2026)

    def test_semillas_distintas_pueden_dar_selecciones_distintas(self):
        valores = [10 * (i + 1) for i in range(60)]
        selecciones = {tuple(x["id"] for x in self._mus(valores, 8, seed=s).selected) for s in range(40)}
        self.assertGreater(len(selecciones), 1)

    def test_sin_semilla_devuelve_la_que_uso(self):
        r = select_sample(SelectionRequest(records=_poblacion([10, 20, 30, 40]), sample_size=2, selection_method="MUS", value_field="monto"))
        self.assertIsNotNone(r.seed_used)
        # Con esa semilla se reproduce la misma selección
        r2 = self._mus([10, 20, 30, 40], 2, seed=r.seed_used)
        self.assertEqual([x["id"] for x in r.selected], [x["id"] for x in r2.selected])

    def test_partidas_iguales_o_mayores_al_intervalo_siempre_salen(self):
        # Total 10,000, n = 10 -> intervalo 1,000. Las partidas de 1,500 y 2,500 son «clave»: salen con cualquier semilla.
        valores = [100] * 20 + [1500] + [100] * 20 + [2500] + [100] * 20   # suma 10,000
        self.assertEqual(sum(valores), 10_000)
        for seed in range(300):
            ids = {x["id"] for x in self._mus(valores, 10, seed=seed).selected}
            self.assertIn(20, ids, f"semilla {seed}")
            self.assertIn(41, ids, f"semilla {seed}")

    def test_selecciona_n_partidas_cuando_ninguna_alcanza_el_intervalo(self):
        # Todas las partidas menores al intervalo: cada marca cae en una partida distinta -> exactamente n selecciones
        valores = [90 + (i % 7) for i in range(200)]
        for seed in range(300):
            self.assertEqual(len(self._mus(valores, 20, seed=seed).selected), 20, f"semilla {seed}")

    def test_cada_partida_sale_con_probabilidad_proporcional_a_su_monto(self):
        # Partida grande = 40 % del total; con n = 1 sale en ~40 % de las semillas
        valores = [400, 100, 100, 100, 100, 100, 100]
        con_grande = sum(1 for s in range(2000) if 0 in {x["id"] for x in self._mus(valores, 1, seed=s).selected})
        self.assertAlmostEqual(con_grande / 2000, 0.40, delta=0.04)

    def test_las_partidas_de_valor_cero_no_se_seleccionan(self):
        valores = [0, 50, 0, 50, 0, 50, 0, 50]
        for seed in range(200):
            for x in self._mus(valores, 2, seed=seed).selected:
                self.assertGreater(x["monto"], 0, f"semilla {seed}")

    def test_los_valores_negativos_cuentan_por_su_valor_absoluto(self):
        r = self._mus([-100, 100, -100, 100], 2, seed=3)
        self.assertEqual(r.interval, 200.0)

    def test_requiere_campo_de_valor(self):
        with self.assertRaises(HTTPException):
            select_sample(SelectionRequest(records=_poblacion([1, 2, 3]), sample_size=1, selection_method="MUS"))

    def test_campo_no_numerico_se_rechaza(self):
        with self.assertRaises(HTTPException):
            select_sample(
                SelectionRequest(records=[{"monto": "abc"}, {"monto": "x"}], sample_size=1, selection_method="MUS", value_field="monto")
            )

    def test_suma_cero_se_rechaza(self):
        with self.assertRaises(HTTPException):
            self._mus([0, 0, 0], 1, seed=1)

    def test_poblacion_vacia_y_muestra_mayor_que_la_poblacion_se_rechazan(self):
        with self.assertRaises(HTTPException):
            select_sample(SelectionRequest(records=[], sample_size=1, selection_method="MUS", value_field="monto"))
        with self.assertRaises(HTTPException):
            self._mus([10, 20], 3, seed=1)


class SeleccionAleatoriaYSistematica(unittest.TestCase):
    def test_aleatoria_reproducible_y_sin_repetidos(self):
        recs = _poblacion(range(100))
        a = select_sample(SelectionRequest(records=recs, sample_size=15, selection_method="RANDOM", seed=7))
        b = select_sample(SelectionRequest(records=recs, sample_size=15, selection_method="RANDOM", seed=7))
        self.assertEqual([x["id"] for x in a.selected], [x["id"] for x in b.selected])
        self.assertEqual(len({x["id"] for x in a.selected}), 15)

    def test_sistematica_toma_una_partida_cada_intervalo(self):
        recs = _poblacion(range(100))
        r = select_sample(SelectionRequest(records=recs, sample_size=10, selection_method="SYSTEMATIC", seed=5))
        ids = [x["id"] for x in r.selected]
        self.assertEqual(r.interval, 10.0)
        self.assertEqual(len(ids), 10)
        self.assertEqual({b - a for a, b in zip(ids, ids[1:])}, {10})


if __name__ == "__main__":
    unittest.main()

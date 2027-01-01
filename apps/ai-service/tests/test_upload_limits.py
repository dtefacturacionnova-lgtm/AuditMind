import io
import unittest
import zipfile
from unittest import mock

from app.services import upload_limits


def _zip(size: int) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("xl/sheet1.xml", b"0" * size)
    return buffer.getvalue()


class UploadLimitsTest(unittest.TestCase):
    def test_un_archivo_normal_pasa(self):
        self.assertIsNone(upload_limits.oversized_reason(b"cuenta,monto\n1,2\n"))
        self.assertIsNone(upload_limits.oversized_reason(_zip(1000)))

    def test_rechaza_lo_que_crece_demasiado_al_descomprimir(self):
        with mock.patch.object(upload_limits, "MAX_UNCOMPRESSED_BYTES", 10_000):
            self.assertIn("descomprimirlo", upload_limits.oversized_reason(_zip(20_000)))


if __name__ == "__main__":
    unittest.main()

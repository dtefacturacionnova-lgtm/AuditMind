"""Un Excel es un ZIP: 5 MB pueden convertirse en varios GB al abrirlos. Se mide lo que declara antes de leerlo con pandas."""
import io
import zipfile

MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_UNCOMPRESSED_BYTES = 400 * 1024 * 1024
MAX_ENTRIES = 5_000


def oversized_reason(content: bytes) -> str | None:
    """Motivo para rechazar el archivo, o None. Un .xls antiguo o un CSV no son ZIP y solo cuentan por su tamaño."""
    if len(content) > MAX_FILE_BYTES:
        return "El archivo supera el límite de 50 MB."
    if not content.startswith(b"PK"):
        return None
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as z:
            infos = z.infolist()
    except zipfile.BadZipFile:
        return None  # pandas dará su propio error al leerlo
    # zipfile no entrega más bytes de los que declara cada entrada, así que lo declarado es un tope real.
    if len(infos) > MAX_ENTRIES or sum(i.file_size for i in infos) > MAX_UNCOMPRESSED_BYTES:
        return "El archivo, al descomprimirlo, es demasiado grande. Divídalo en partes más pequeñas."
    return None

"""Autenticación interna compartida entre servicios — la API NestJS llama con el header x-internal-key.

Una sola implementación para TODO el servicio:
- `verify_internal_key(valor)`: para quien necesite comprobar a mano (los routers que ya la llaman dentro de cada ruta).
- `require_internal_key`: dependencia de FastAPI que main.py aplica a CADA router (salvo /health): una ruta nueva queda protegida aunque se
  olvide de llamar a la comprobación.

Falla cerrado: sin ninguna clave configurada, todo se rechaza. Compara en tiempo constante y acepta, de forma opcional, la clave ANTERIOR
(INTERNAL_API_KEY_PREVIOUS) mientras se rota la clave sin cortar el servicio.
"""
import hmac
from typing import Optional

from fastapi import Header, HTTPException

from app.config import settings


# Un gestor de procesos mal configurado puede pasar la variable ausente como el TEXTO «undefined» o «null»: eso no es una clave.
_NOT_A_KEY = {"undefined", "null", "none"}


def _clean(k: str) -> str:
    k = (k or "").strip()
    return "" if k.lower() in _NOT_A_KEY else k


def configured_keys() -> list[str]:
    return [k for k in (_clean(settings.INTERNAL_API_KEY), _clean(settings.INTERNAL_API_KEY_PREVIOUS)) if k]


def has_primary_key() -> bool:
    return bool(_clean(settings.INTERNAL_API_KEY))


def verify_internal_key(x_internal_key: Optional[str]) -> None:
    """Verifica que la petición viene de nuestra API NestJS (llamada interna de servicio)."""
    keys = configured_keys()
    if not x_internal_key or not keys:
        raise HTTPException(status_code=401, detail="Clave interna inválida")
    given = x_internal_key.encode("utf-8")
    # Se comparan todas (sin cortar en la primera que coincide) para no dar pistas por tiempo.
    ok = False
    for k in keys:
        ok |= hmac.compare_digest(given, k.encode("utf-8"))
    if not ok:
        raise HTTPException(status_code=401, detail="Clave interna inválida")


def require_internal_key(x_internal_key: Optional[str] = Header(default=None, alias="x-internal-key")) -> None:
    """Dependencia de FastAPI: exige la clave interna en el router entero."""
    verify_internal_key(x_internal_key)

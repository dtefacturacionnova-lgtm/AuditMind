/**
 * Freno para los comandos que escriben o pueden vaciar la base (migrate dev, seed, usuarios demo): solo corren contra una base local,
 * porque el .env de desarrollo puede apuntar a producción. No imprime las direcciones (llevan contraseña).
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

function assertLocal(names = ['DATABASE_URL', 'DIRECT_URL']) {
  for (const name of names) {
    const value = process.env[name];
    if (!value) continue;
    let host = '';
    try { host = new URL(value).hostname; } catch { /* dirección ilegible: se trata como remota */ }
    if (!LOCAL.has(host)) {
      console.error(`\n✋  Comando detenido: ${name} no apunta a una base local (localhost o 127.0.0.1).\n    Cambie las variables a su base de pruebas antes de volver a intentarlo.\n`);
      process.exit(1);
    }
  }
}

module.exports = { assertLocal };
if (require.main === module) assertLocal();

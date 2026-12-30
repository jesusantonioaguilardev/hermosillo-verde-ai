// Reglas fijas de las fotos. Quién puede subir, ver o borrar cada foto lo decide la base de datos (migrations/);
// aquí solo se fijan el tamaño, el tipo, la duración de los enlaces y la forma de las rutas.
export const TIPO = 'image/jpeg';
export const SUBIR_SEGUNDOS = 300;
export const CARPETAS = {
    reportes: { maximo: 1_048_576, verSegundos: 3600 },
    perfiles: { maximo: 204_800, verSegundos: 600 }
};
export const MAX_RUTAS = 50;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const FORMA_RUTA = {
    reportes: new RegExp(`^${UUID}/${UUID}\\.jpg$`),
    perfiles: new RegExp(`^[A-Za-z0-9_-]{1,64}/${UUID}\\.jpg$`)
};
export const FORMA_SITIO = new RegExp(`^${UUID}$`);
export const FORMA_USUARIO = /^[A-Za-z0-9_-]{1,64}$/;

export const esCarpeta = valor => typeof valor === 'string' && Object.hasOwn(CARPETAS, valor);
export const claveS3 = (carpeta, ruta) => `${carpeta}/${ruta}`;

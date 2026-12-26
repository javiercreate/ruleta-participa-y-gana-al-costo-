import {
  ensureSchema,
  getConfig,
  getPremiosRuleta,
  json,
  toErrorResponse,
  methodNotAllowed,
} from '../../lib/core.js';

// Lista pública de premios (solo nombres y tipo). No expone probabilidades ni topes.
export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') return methodNotAllowed(['GET']);
  try {
    await ensureSchema(env);
    const [config, premios] = await Promise.all([getConfig(env), getPremiosRuleta(env)]);
    return json({
      ok: true,
      config: {
        negocio_nombre: config.negocio_nombre,
        sorteo_texto: config.sorteo_texto,
        giros_base: config.giros_base,
      },
      premios: premios.map((p) => ({ nombre: p.nombre, tipo: p.tipo })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

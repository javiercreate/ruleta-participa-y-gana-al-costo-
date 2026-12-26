import {
  ApiError,
  adminGuard,
  getConfig,
  json,
  toErrorResponse,
  methodNotAllowed,
} from '../../../lib/core.js';

export async function onRequest(context) {
  const { request, env } = context;
  try {
    await adminGuard(request, env);

    if (request.method === 'GET') {
      return json({ ok: true, config: await getConfig(env) });
    }

    if (request.method !== 'PUT') return methodNotAllowed(['GET', 'PUT']);

    let body;
    try {
      body = await request.json();
    } catch {
      throw new ApiError(400, 'datos_invalidos', 'Datos inválidos.');
    }

    const negocio_nombre = String(body?.negocio_nombre ?? '').replace(/\s+/g, ' ').trim();
    const sorteo_texto = String(body?.sorteo_texto ?? '').replace(/\s+/g, ' ').trim();
    if (negocio_nombre.length < 1 || negocio_nombre.length > 80) {
      throw new ApiError(400, 'negocio_invalido', 'El nombre del negocio debe tener entre 1 y 80 caracteres.');
    }
    if (sorteo_texto.length < 1 || sorteo_texto.length > 80) {
      throw new ApiError(400, 'sorteo_invalido', 'El nombre del sorteo debe tener entre 1 y 80 caracteres.');
    }

    const giros_base = Number(body?.giros_base);
    const max_giros_dia = Number(body?.max_giros_dia);
    if (!Number.isInteger(giros_base) || giros_base < 1 || giros_base > 10) {
      throw new ApiError(400, 'giros_invalidos', 'Los giros base por día deben ser un entero entre 1 y 10.');
    }
    if (!Number.isInteger(max_giros_dia) || max_giros_dia < giros_base || max_giros_dia > 30) {
      throw new ApiError(
        400,
        'max_invalido',
        'El máximo de giros por día debe ser un entero entre los giros base y 30.'
      );
    }

    const ahora = new Date().toISOString();
    const entradas = {
      negocio_nombre,
      sorteo_texto,
      giros_base: String(giros_base),
      max_giros_dia: String(max_giros_dia),
      actualizado_en: ahora,
    };
    await env.DB.batch(
      Object.entries(entradas).map(([key, value]) =>
        env.DB.prepare('INSERT OR REPLACE INTO config (key, value) VALUES (?, ?)').bind(key, value)
      )
    );

    return json({ ok: true, config: await getConfig(env) });
  } catch (err) {
    return toErrorResponse(err);
  }
}

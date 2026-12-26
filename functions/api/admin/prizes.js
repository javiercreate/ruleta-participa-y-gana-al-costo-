import {
  ApiError,
  adminGuard,
  json,
  TIPOS_PREMIO,
  toErrorResponse,
  methodNotAllowed,
} from '../../../lib/core.js';

function validarPremio(body) {
  const nombre = String(body?.nombre ?? '').replace(/\s+/g, ' ').trim();
  if (nombre.length < 1 || nombre.length > 60) {
    throw new ApiError(400, 'nombre_invalido', 'El nombre del premio debe tener entre 1 y 60 caracteres.');
  }
  const tipo = String(body?.tipo ?? '');
  if (!TIPOS_PREMIO.includes(tipo)) {
    throw new ApiError(400, 'tipo_invalido', 'Elige un tipo de premio válido.');
  }
  const peso = Number(body?.peso);
  if (!Number.isFinite(peso) || peso < 0 || peso > 10000) {
    throw new ApiError(400, 'peso_invalido', 'La probabilidad (peso) debe ser un número entre 0 y 10000.');
  }

  let tope = null;
  if (tipo !== 'nada' && body?.tope_diario !== null && body?.tope_diario !== undefined && body?.tope_diario !== '') {
    const n = Number(body.tope_diario);
    if (!Number.isInteger(n) || n < 1 || n > 100000) {
      throw new ApiError(400, 'tope_invalido', 'El tope diario debe ser un número entero mayor que 0, o quedar vacío.');
    }
    tope = n;
  }

  const activo = tipo === 'nada' ? 1 : body?.activo ? 1 : 0;
  return { nombre, tipo, peso, tope, activo };
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    await adminGuard(request, env);
    const now = new Date().toISOString();

    if (request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch {
        throw new ApiError(400, 'datos_invalidos', 'Datos inválidos.');
      }
      const datos = validarPremio(body);
      if (datos.tipo === 'nada') {
        const ya = await env.DB.prepare("SELECT id FROM prizes WHERE tipo = 'nada'").first();
        if (ya) {
          throw new ApiError(400, 'nada_duplicado', 'Ya existe el premio "Sigue participando". Solo puede haber uno.');
        }
      }
      const max = await env.DB.prepare('SELECT COALESCE(MAX(orden), 0) AS m FROM prizes').first();
      const orden = (Number(max?.m) || 0) + 1;
      const res = await env.DB.prepare(
        `INSERT INTO prizes (nombre, tipo, peso, tope_diario, activo, orden, actualizado_en)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(datos.nombre, datos.tipo, datos.peso, datos.tope, datos.activo, orden, now)
        .run();
      return json({ ok: true, id: res.meta?.last_row_id });
    }

    if (request.method === 'PUT') {
      let body;
      try {
        body = await request.json();
      } catch {
        throw new ApiError(400, 'datos_invalidos', 'Datos inválidos.');
      }
      const id = Number(body?.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new ApiError(400, 'id_invalido', 'Premio no encontrado.');
      }
      const actual = await env.DB.prepare('SELECT * FROM prizes WHERE id = ?').bind(id).first();
      if (!actual) throw new ApiError(404, 'no_encontrado', 'El premio ya no existe.');

      const datos = validarPremio(body);
      if (actual.tipo === 'nada') {
        if (datos.tipo !== 'nada') {
          throw new ApiError(400, 'nada_fijo', 'El premio "Sigue participando" no puede cambiar de tipo.');
        }
        datos.activo = 1;
        datos.tope = null;
      }
      const orden = Number.isInteger(Number(body?.orden)) ? Number(body.orden) : actual.orden;
      await env.DB.prepare(
        `UPDATE prizes SET nombre = ?, tipo = ?, peso = ?, tope_diario = ?, activo = ?, orden = ?, actualizado_en = ?
         WHERE id = ?`
      )
        .bind(datos.nombre, datos.tipo, datos.peso, datos.tope, datos.activo, orden, now, id)
        .run();
      return json({ ok: true });
    }

    if (request.method === 'DELETE') {
      const url = new URL(request.url);
      let id = Number(url.searchParams.get('id'));
      if (!id) {
        try {
          const body = await request.json();
          id = Number(body?.id);
        } catch {
          id = NaN;
        }
      }
      if (!Number.isInteger(id) || id <= 0) {
        throw new ApiError(400, 'id_invalido', 'Premio no encontrado.');
      }
      const actual = await env.DB.prepare('SELECT * FROM prizes WHERE id = ?').bind(id).first();
      if (!actual) throw new ApiError(404, 'no_encontrado', 'El premio ya no existe.');
      if (actual.tipo === 'nada') {
        throw new ApiError(400, 'nada_fijo', 'El premio "Sigue participando" no se puede eliminar.');
      }
      await env.DB.prepare('DELETE FROM prizes WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }

    return methodNotAllowed(['POST', 'PUT', 'DELETE']);
  } catch (err) {
    return toErrorResponse(err);
  }
}

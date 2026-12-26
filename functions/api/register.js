import {
  ApiError,
  ensureSchema,
  getConfig,
  dayKey,
  json,
  limpiarNombre,
  normalizarTelefono,
  crearSesionParticipante,
  estadoParticipante,
  toErrorResponse,
  methodNotAllowed,
} from '../../lib/core.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return methodNotAllowed(['POST']);
  try {
    await ensureSchema(env);
    await getConfig(env); // valida configuración y secreto de sesiones

    let body;
    try {
      body = await request.json();
    } catch {
      throw new ApiError(400, 'datos_invalidos', 'Envía tu nombre y tu teléfono.');
    }

    const nombre = limpiarNombre(body?.nombre);
    const telefono = normalizarTelefono(body?.telefono);
    if (!nombre) {
      throw new ApiError(400, 'nombre_invalido', 'Escribe tu nombre (entre 2 y 60 letras).');
    }
    if (!telefono) {
      throw new ApiError(400, 'telefono_invalido', 'Escribe un teléfono válido (solo números, al menos 10 dígitos).');
    }

    const now = new Date().toISOString();
    const day = dayKey();
    const existente = await env.DB.prepare('SELECT * FROM participants WHERE telefono = ?')
      .bind(telefono)
      .first();

    let participante;
    if (existente) {
      await env.DB.prepare('UPDATE participants SET nombre = ?, ultima_visita = ? WHERE id = ?')
        .bind(nombre, now, existente.id)
        .run();
      participante = { ...existente, nombre, ultima_visita: now };
    } else {
      const res = await env.DB.prepare(
        `INSERT INTO participants (telefono, nombre, creado_en, ultima_visita)
         VALUES (?, ?, ?, ?)`
      )
        .bind(telefono, nombre, now, now)
        .run();
      const id = res.meta?.last_row_id;
      participante = {
        id,
        telefono,
        nombre,
        creado_en: now,
        ultima_visita: now,
        giros_totales: 0,
        premios_ganados: 0,
        producto_ganado: 0,
        ultimo_producto_en: null,
      };
    }

    await env.DB.prepare(
      'INSERT OR IGNORE INTO daily_plays (participant_id, dia) VALUES (?, ?)'
    )
      .bind(participante.id, day)
      .run();

    const estado = await estadoParticipante(env, participante, day);
    const cookie = await crearSesionParticipante(request, env, participante.id);
    return json({ ok: true, ...estado }, 200, { 'set-cookie': cookie });
  } catch (err) {
    return toErrorResponse(err);
  }
}

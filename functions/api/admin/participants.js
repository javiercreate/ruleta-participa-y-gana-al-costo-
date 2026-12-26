import {
  ApiError,
  adminGuard,
  dayKey,
  json,
  limpiarNombre,
  normalizarTelefono,
  toErrorResponse,
  methodNotAllowed,
} from '../../../lib/core.js';

async function leerJson(request) {
  try {
    return await request.json();
  } catch {
    throw new ApiError(400, 'datos_invalidos', 'Envía los datos del participante.');
  }
}

function idValido(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) {
    throw new ApiError(400, 'id_invalido', 'El participante no es válido.');
  }
  return id;
}

async function buscarParticipante(env, id) {
  const p = await env.DB.prepare('SELECT * FROM participants WHERE id = ?').bind(id).first();
  if (!p) throw new ApiError(404, 'no_encontrado', 'El participante ya no existe.');
  return p;
}

async function listar(request, env) {
  const url = new URL(request.url);
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 60);
  const limitParam = Number(url.searchParams.get('limit'));
  const limit = Number.isInteger(limitParam) && limitParam > 0 ? Math.min(limitParam, 2000) : 500;
  const day = dayKey();
  const like = `%${q}%`;

  const res = await env.DB.prepare(
    `SELECT p.id, p.nombre, p.telefono, p.creado_en, p.ultima_visita,
            p.giros_totales, p.premios_ganados, p.producto_ganado,
            (SELECT COUNT(*) FROM daily_plays d WHERE d.participant_id = p.id AND d.dia = ?) AS giros_hoy,
            (SELECT COALESCE(SUM(d.giros_usados), 0) FROM daily_plays d WHERE d.participant_id = p.id AND d.dia = ?) AS giros_usados_hoy
     FROM participants p
     WHERE (? = '' OR p.nombre LIKE ? OR p.telefono LIKE ?)
     ORDER BY p.creado_en DESC
     LIMIT ?`
  )
    .bind(day, day, q, like, like, limit)
    .all();

  const premiosRes = await env.DB.prepare(
    `SELECT participant_id, prize_nombre, prize_tipo, COUNT(*) AS veces
     FROM spins
     WHERE otorgado = 1 AND prize_tipo != 'nada'
     GROUP BY participant_id, prize_nombre, prize_tipo
     ORDER BY participant_id, prize_nombre`
  ).all();
  const premiosPorParticipante = new Map();
  for (const row of premiosRes.results || []) {
    const lista = premiosPorParticipante.get(row.participant_id) || [];
    lista.push({ nombre: row.prize_nombre, tipo: row.prize_tipo, veces: Number(row.veces) || 0 });
    premiosPorParticipante.set(row.participant_id, lista);
  }

  const totalRes = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM participants
     WHERE (? = '' OR nombre LIKE ? OR telefono LIKE ?)`
  )
    .bind(q, like, like)
    .first();

  const participantes = (res.results || []).map((p) => ({
    id: p.id,
    nombre: p.nombre,
    telefono: p.telefono,
    creado_en: p.creado_en,
    ultima_visita: p.ultima_visita,
    giros_totales: Number(p.giros_totales) || 0,
    giros_hoy: Number(p.giros_usados_hoy) || 0,
    premios_ganados: Number(p.premios_ganados) || 0,
    premios: premiosPorParticipante.get(p.id) || [],
  }));

  return json({
    ok: true,
    dia: day,
    total: Number(totalRes?.n) || 0,
    mostrados: participantes.length,
    participantes,
  });
}

async function editar(request, env) {
  const body = await leerJson(request);
  const id = idValido(body?.id);
  const nombre = limpiarNombre(body?.nombre);
  const telefono = normalizarTelefono(body?.telefono);
  if (!nombre) {
    throw new ApiError(400, 'nombre_invalido', 'Escribe un nombre de 2 a 60 letras.');
  }
  if (!telefono) {
    throw new ApiError(400, 'telefono_invalido', 'Escribe un teléfono válido (solo números, al menos 10 dígitos).');
  }

  await buscarParticipante(env, id);
  const duplicado = await env.DB.prepare(
    'SELECT id FROM participants WHERE telefono = ? AND id != ?'
  )
    .bind(telefono, id)
    .first();
  if (duplicado) {
    throw new ApiError(409, 'telefono_en_uso', 'Ese teléfono ya está registrado por otro participante.');
  }

  await env.DB.prepare('UPDATE participants SET nombre = ?, telefono = ? WHERE id = ?')
    .bind(nombre, telefono, id)
    .run();

  return json({ ok: true, participante: { id, nombre, telefono } });
}

async function reiniciarGiros(request, env) {
  const body = await leerJson(request);
  const id = idValido(body?.id);
  await buscarParticipante(env, id);
  const day = dayKey();
  await env.DB.prepare(
    `INSERT INTO daily_plays (participant_id, dia, giros_usados, giros_extra)
     VALUES (?, ?, 0, 0)
     ON CONFLICT (participant_id, dia) DO UPDATE SET giros_usados = 0, giros_extra = 0`
  )
    .bind(id, day)
    .run();
  return json({ ok: true, id, dia: day });
}

async function eliminar(request, env) {
  const url = new URL(request.url);
  const id = idValido(url.searchParams.get('id'));
  await buscarParticipante(env, id);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM spins WHERE participant_id = ?').bind(id),
    env.DB.prepare('DELETE FROM daily_plays WHERE participant_id = ?').bind(id),
    env.DB.prepare('DELETE FROM participants WHERE id = ?').bind(id),
  ]);
  return json({ ok: true, id });
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method;
  if (!['GET', 'PUT', 'POST', 'DELETE'].includes(method)) {
    return methodNotAllowed(['GET', 'PUT', 'POST', 'DELETE']);
  }
  try {
    await adminGuard(request, env);
    if (method === 'GET') return await listar(request, env);
    if (method === 'PUT') return await editar(request, env);
    if (method === 'POST') return await reiniciarGiros(request, env);
    return await eliminar(request, env);
  } catch (err) {
    return toErrorResponse(err);
  }
}

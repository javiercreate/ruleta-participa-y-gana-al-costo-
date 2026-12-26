import {
  adminGuard,
  dayKey,
  json,
  toErrorResponse,
  methodNotAllowed,
} from '../../../lib/core.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') return methodNotAllowed(['GET']);
  try {
    await adminGuard(request, env);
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
  } catch (err) {
    return toErrorResponse(err);
  }
}

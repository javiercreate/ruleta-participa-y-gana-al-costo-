import {
  ensureSchema,
  dayKey,
  json,
  participanteSesionIniciada,
  estadoParticipante,
  toErrorResponse,
  methodNotAllowed,
} from '../../lib/core.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') return methodNotAllowed(['GET']);
  try {
    await ensureSchema(env);
    const payload = await participanteSesionIniciada(request, env);
    if (!payload) {
      return json({ ok: true, sesion: false });
    }
    const participante = await env.DB.prepare('SELECT * FROM participants WHERE id = ?')
      .bind(payload.pid)
      .first();
    if (!participante) return json({ ok: true, sesion: false });

    const day = dayKey();
    await env.DB.prepare(
      'INSERT OR IGNORE INTO daily_plays (participant_id, dia) VALUES (?, ?)'
    )
      .bind(participante.id, day)
      .run();
    const estado = await estadoParticipante(env, participante, day);
    return json({ ok: true, sesion: true, ...estado });
  } catch (err) {
    return toErrorResponse(err);
  }
}

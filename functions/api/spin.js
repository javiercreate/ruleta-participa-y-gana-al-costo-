import {
  ApiError,
  ensureSchema,
  getConfig,
  dayKey,
  json,
  participanteSesionIniciada,
  calcGiros,
  elegirPremio,
  toErrorResponse,
  methodNotAllowed,
} from '../../lib/core.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return methodNotAllowed(['POST']);
  try {
    await ensureSchema(env);
    const sesion = await participanteSesionIniciada(request, env);
    if (!sesion) {
      throw new ApiError(401, 'sin_sesion', 'Tu sesión terminó. Regístrate de nuevo para girar.');
    }

    const config = await getConfig(env);
    const day = dayKey();
    const nowIso = new Date().toISOString();

    // Crea la fila del día si no existe (por ejemplo, si abrió la app pasada la medianoche).
    await env.DB.prepare(
      'INSERT OR IGNORE INTO daily_plays (participant_id, dia) VALUES (?, ?)'
    )
      .bind(sesion.pid, day)
      .run();

    // Reclamo atómico del giro: solo avanza si aún le quedan giros válidos.
    // Se valida en el servidor por teléfono (participante) y por día.
    const claim = await env.DB.prepare(
      `UPDATE daily_plays
       SET giros_usados = giros_usados + 1
       WHERE participant_id = ? AND dia = ?
         AND giros_usados < MIN(giros_extra + ?, ?)`
    )
      .bind(sesion.pid, day, config.giros_base, config.max_giros_dia)
      .run();

    if ((claim.meta?.changes || 0) !== 1) {
      throw new ApiError(409, 'sin_giros', 'Ya usaste tus giros de hoy. Vuelve mañana para girar otra vez.');
    }

    const [participante, daily] = await Promise.all([
      env.DB.prepare('SELECT * FROM participants WHERE id = ?').bind(sesion.pid).first(),
      env.DB.prepare('SELECT * FROM daily_plays WHERE participant_id = ? AND dia = ?')
        .bind(sesion.pid, day)
        .first(),
    ]);
    if (!participante) {
      throw new ApiError(401, 'sin_sesion', 'Tu sesión terminó. Regístrate de nuevo para girar.');
    }

    const decision = await elegirPremio(env, participante, daily, config, day, nowIso);
    const premio = decision.premio;
    const esNada = premio.tipo === 'nada';
    const esProducto = premio.tipo === 'producto';
    const esRonda = premio.tipo === 'ronda';
    const otorgado = esNada ? 0 : 1;

    const tareas = [];
    tareas.push(
      env.DB.prepare(
        `INSERT INTO spins (participant_id, dia, prize_id, prize_nombre, prize_tipo, otorgado, creado_en)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(sesion.pid, day, premio.id ?? null, premio.nombre, premio.tipo, otorgado, nowIso)
    );
    tareas.push(
      env.DB.prepare(
        `UPDATE participants
         SET giros_totales = giros_totales + 1,
             premios_ganados = premios_ganados + ?,
             producto_ganado = producto_ganado + ?,
             ultimo_producto_en = ?,
             ultima_visita = ?
         WHERE id = ?`
      ).bind(
        otorgado,
        esProducto ? 1 : 0,
        esProducto ? nowIso : participante.ultimo_producto_en || null,
        nowIso,
        sesion.pid
      )
    );
    if (otorgado) {
      tareas.push(
        env.DB.prepare(
          'UPDATE daily_plays SET premios_ganados = premios_ganados + 1 WHERE participant_id = ? AND dia = ?'
        ).bind(sesion.pid, day)
      );
    }
    if (esRonda) {
      tareas.push(
        env.DB.prepare(
          'UPDATE daily_plays SET giros_extra = giros_extra + 1 WHERE participant_id = ? AND dia = ?'
        ).bind(sesion.pid, day)
      );
    }
    await env.DB.batch(tareas);

    const dailyFinal = await env.DB.prepare(
      'SELECT * FROM daily_plays WHERE participant_id = ? AND dia = ?'
    )
      .bind(sesion.pid, day)
      .first();
    const giros = calcGiros(config, dailyFinal);

    return json({
      ok: true,
      premio: {
        id: premio.id ?? null,
        nombre: premio.nombre,
        tipo: premio.tipo,
        otorgado,
      },
      indice: decision.indice,
      ruleta: decision.premios,
      giros,
      terminado: giros.disponibles === 0,
      config: {
        negocio_nombre: config.negocio_nombre,
        sorteo_texto: config.sorteo_texto,
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

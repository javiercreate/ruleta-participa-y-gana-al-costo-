import {
  adminGuard,
  dayKey,
  getConfig,
  json,
  PRODUCTO_MAX_POR_100,
  toErrorResponse,
  methodNotAllowed,
} from '../../../lib/core.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') return methodNotAllowed(['GET']);
  try {
    await adminGuard(request, env);
    const day = dayKey();
    const [config, premiosRes, winsRes, statsRes, ultimasRes] = await Promise.all([
      getConfig(env),
      env.DB.prepare(
        'SELECT id, nombre, tipo, peso, tope_diario, activo, orden FROM prizes ORDER BY orden ASC, id ASC'
      ).all(),
      env.DB.prepare(
        'SELECT prize_id, COUNT(*) AS n FROM spins WHERE dia = ? AND otorgado = 1 GROUP BY prize_id'
      )
        .bind(day)
        .all(),
      env.DB.prepare(
        `SELECT
           (SELECT COUNT(*) FROM participants) AS participantes,
           (SELECT COUNT(*) FROM spins WHERE dia = ?) AS giros_hoy,
           (SELECT COUNT(*) FROM spins WHERE dia = ? AND otorgado = 1 AND prize_tipo = 'producto') AS productos_hoy,
           (SELECT COUNT(*) FROM spins WHERE dia = ? AND otorgado = 1) AS premios_hoy`
      )
        .bind(day, day, day)
        .all(),
      env.DB.prepare(
        "SELECT COUNT(*) AS n FROM (SELECT prize_tipo FROM spins WHERE otorgado = 1 ORDER BY id DESC LIMIT 100) WHERE prize_tipo = 'producto'"
      ).first(),
    ]);

    const wins = new Map();
    for (const row of winsRes.results || []) wins.set(row.prize_id, Number(row.n) || 0);

    const premios = premiosRes.results || [];
    const totalPesosActivos = premios
      .filter((p) => p.activo && p.tipo !== 'nada')
      .reduce((acc, p) => acc + Math.max(0, Number(p.peso) || 0), 0);
    const pesosConNada = premios
      .filter((p) => p.activo)
      .reduce((acc, p) => acc + Math.max(0, Number(p.peso) || 0), 0);

    const stats = statsRes.results?.[0] || {};
    return json({
      ok: true,
      dia: day,
      config,
      premios: premios.map((p) => {
        const peso = Math.max(0, Number(p.peso) || 0);
        let probabilidad = 0;
        if (pesosConNada > 0 && p.activo) probabilidad = (peso / pesosConNada) * 100;
        return {
          ...p,
          ganados_hoy: wins.get(p.id) || 0,
          probabilidad,
          // Referencia: cuánto pesa frente al total de premios que no son "sigue participando".
          probabilidad_sin_nada: p.tipo === 'nada' || !p.activo || totalPesosActivos <= 0
            ? 0
            : (peso / totalPesosActivos) * 100,
        };
      }),
      stats: {
        participantes: Number(stats.participantes) || 0,
        giros_hoy: Number(stats.giros_hoy) || 0,
        premios_hoy: Number(stats.premios_hoy) || 0,
        productos_hoy: Number(stats.productos_hoy) || 0,
        productos_ultimas_100: Number(ultimasRes?.n) || 0,
        limite_productos_100: PRODUCTO_MAX_POR_100,
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

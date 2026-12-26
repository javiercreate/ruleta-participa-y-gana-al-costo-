import {
  adminGuard,
  dayKey,
  TZ,
  toErrorResponse,
  methodNotAllowed,
} from '../../../lib/core.js';

function formatoFecha(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('es-VE', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
}

function csvCell(value) {
  let s = String(value ?? '');
  // Evita que Excel interprete como fórmula un texto que empiece con = + - @.
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') return methodNotAllowed(['GET']);
  try {
    await adminGuard(request, env);
    const day = dayKey();

    const res = await env.DB.prepare(
      `SELECT p.id, p.nombre, p.telefono, p.creado_en, p.ultima_visita, p.giros_totales, p.premios_ganados,
              (SELECT COALESCE(SUM(d.giros_usados), 0) FROM daily_plays d WHERE d.participant_id = p.id AND d.dia = ?) AS giros_hoy
       FROM participants p
       ORDER BY p.creado_en ASC`
    )
      .bind(day)
      .all();

    const premiosRes = await env.DB.prepare(
      `SELECT participant_id, prize_nombre, COUNT(*) AS veces
       FROM spins
       WHERE otorgado = 1 AND prize_tipo != 'nada'
       GROUP BY participant_id, prize_nombre
       ORDER BY participant_id, prize_nombre`
    ).all();
    const premiosPorParticipante = new Map();
    for (const row of premiosRes.results || []) {
      const lista = premiosPorParticipante.get(row.participant_id) || [];
      lista.push(row.veces > 1 ? `${row.prize_nombre} (x${row.veces})` : row.prize_nombre);
      premiosPorParticipante.set(row.participant_id, lista);
    }

    const lineas = [
      ['Nombre', 'Teléfono', 'Fecha de registro', 'Última visita', 'Giros totales', 'Giros hoy', 'Premios ganados', 'Premios'].map(csvCell).join(','),
    ];
    for (const p of res.results || []) {
      lineas.push(
        [
          p.nombre,
          p.telefono,
          formatoFecha(p.creado_en),
          formatoFecha(p.ultima_visita),
          Number(p.giros_totales) || 0,
          Number(p.giros_hoy) || 0,
          Number(p.premios_ganados) || 0,
          (premiosPorParticipante.get(p.id) || []).join(' | '),
        ]
          .map(csvCell)
          .join(',')
      );
    }

    const csv = '\uFEFF' + lineas.join('\r\n') + '\r\n';
    return new Response(csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="participantes-alcosto-${day}.csv"`,
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

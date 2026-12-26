// Núcleo compartido por las Functions de Cloudflare Pages.
// Reglas del juego, sesiones firmadas y acceso a la base D1.

const encoder = new TextEncoder();

export const TZ = 'America/Caracas';

// Regla fija del negocio: en una ventana de 100 jugadas seguidas
// no puede haber más de 5 premios de producto (arroz o refresco).
export const PRODUCTO_MAX_POR_100 = 5;
// Si alguien ya ganó un producto, su probabilidad de producto baja durante estos días.
export const PRODUCTO_DIAS_PENALIZACION = 7;
export const PRODUCTO_FACTOR = 0.5;
// Si alguien participó antes y no ganó nada, su probabilidad de ganar algo
// (ticket o ronda extra) sube un poco por cada día seguido sin ganar.
export const SUERTE_INCREMENTO = 0.15;
export const SUERTE_MAX_DIAS = 3;
// Cada escaneo da los giros base y como máximo una ronda extra en el día.
export const MAX_RONDAS_EXTRA = 1;

export const PARTICIPANT_COOKIE = 'alcosto_sesion';
export const ADMIN_COOKIE = 'alcosto_admin';
const PARTICIPANT_SESION_DIAS = 180;
const ADMIN_SESION_HORAS = 12;

export const CONFIG_DEFAULTS = {
  negocio_nombre: 'Contreras Alcosto Minimarket',
  sorteo_texto: 'gran sorteo del jueves',
  giros_base: '2',
  max_giros_dia: '3',
};

// Premios iniciales. El id es fijo para que la carga inicial sea idempotente.
export const PREMIOS_INICIALES = [
  { id: 1, nombre: '3 tickets para la rifa del jueves', tipo: 'ticket', peso: 30, tope_diario: null, orden: 1 },
  { id: 2, nombre: 'Una ronda más', tipo: 'ronda', peso: 25, tope_diario: null, orden: 2 },
  { id: 3, nombre: 'Un kilo de arroz', tipo: 'producto', peso: 2.5, tope_diario: 2, orden: 3 },
  { id: 4, nombre: 'Un refresco', tipo: 'producto', peso: 2.5, tope_diario: 2, orden: 4 },
  { id: 5, nombre: 'Sigue participando', tipo: 'nada', peso: 40, tope_diario: null, orden: 5 },
];

export const TIPOS_PREMIO = ['producto', 'ticket', 'ronda', 'nada'];

export class ApiError extends Error {
  constructor(status, code, mensaje) {
    super(mensaje);
    this.status = status;
    this.code = code;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

export function toErrorResponse(err) {
  if (err instanceof ApiError) {
    return json({ error: err.code, mensaje: err.message }, err.status);
  }
  console.error('Error interno:', err && err.stack ? err.stack : err);
  return json({ error: 'error_interno', mensaje: 'Ocurrió un error. Intenta de nuevo.' }, 500);
}

export function methodNotAllowed(allowed) {
  return json(
    { error: 'metodo_no_permitido', mensaje: 'Método no permitido.' },
    405,
    { allow: allowed.join(', ') }
  );
}

// ---------------------------------------------------------------------------
// Fechas y validaciones
// ---------------------------------------------------------------------------

export function dayKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function normalizarTelefono(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('58')) d = '0' + d.slice(2);
  if (d.length < 10 || d.length > 15) return null;
  return d;
}

export function limpiarNombre(raw) {
  const s = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length < 2 || s.length > 60) return null;
  return s;
}

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// ---------------------------------------------------------------------------
// Cookies y sesiones firmadas (HMAC-SHA256)
// ---------------------------------------------------------------------------

export function getCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function makeCookie(request, name, value, maxAgeSeconds) {
  const https = new URL(request.url).protocol === 'https:';
  const bits = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (https) bits.push('Secure');
  return bits.join('; ');
}

export function clearCookie(request, name) {
  return makeCookie(request, name, '', 0);
}

function requireSecret(env) {
  const secret = env.SESSION_SECRET || env.ADMIN_PASSWORD;
  if (!secret) {
    throw new ApiError(
      503,
      'no_configurado',
      'Falta configurar la clave de administrador (ADMIN_PASSWORD) en el servidor.'
    );
  }
  return secret;
}

async function sessionKey(env) {
  const secret = requireSecret(env);
  return crypto.subtle.importKey(
    'raw',
    encoder.encode('alcosto-sesiones-v1|' + secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

function b64urlFromBytes(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlToBytes(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function b64urlEncode(str) {
  return b64urlFromBytes(encoder.encode(str));
}

function b64urlDecode(str) {
  return new TextDecoder().decode(b64urlToBytes(str));
}

export async function createToken(env, payload) {
  const key = await sessionKey(env);
  const data = b64urlEncode(JSON.stringify(payload));
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return `${data}.${b64urlFromBytes(new Uint8Array(sig))}`;
}

export async function verifyToken(env, token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  try {
    const [data, sig] = token.split('.');
    if (!data || !sig) return null;
    const key = await sessionKey(env);
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      b64urlToBytes(sig),
      encoder.encode(data)
    );
    if (!ok) return null;
    const payload = JSON.parse(b64urlDecode(data));
    if (!payload || typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function sha256(text) {
  return crypto.subtle.digest('SHA-256', encoder.encode(text));
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function checkAdminPassword(env, password) {
  if (!env.ADMIN_PASSWORD) {
    throw new ApiError(
      503,
      'admin_no_configurado',
      'Falta configurar la clave de administrador (ADMIN_PASSWORD) en el servidor.'
    );
  }
  const a = new Uint8Array(await sha256('alcosto-admin|' + String(password ?? '')));
  const b = new Uint8Array(await sha256('alcosto-admin|' + env.ADMIN_PASSWORD));
  return bytesEqual(a, b);
}

export async function participanteSesionIniciada(request, env, cookieValue) {
  const token = cookieValue ?? getCookie(request, PARTICIPANT_COOKIE);
  const payload = await verifyToken(env, token);
  if (!payload || !payload.pid) return null;
  return payload;
}

export async function crearSesionParticipante(request, env, participanteId) {
  const token = await createToken(env, {
    pid: participanteId,
    exp: Date.now() + PARTICIPANT_SESION_DIAS * 24 * 60 * 60 * 1000,
  });
  return makeCookie(request, PARTICIPANT_COOKIE, token, PARTICIPANT_SESION_DIAS * 24 * 60 * 60);
}

export async function crearSesionAdmin(request, env) {
  const token = await createToken(env, {
    rol: 'admin',
    exp: Date.now() + ADMIN_SESION_HORAS * 60 * 60 * 1000,
  });
  return makeCookie(request, ADMIN_COOKIE, token, ADMIN_SESION_HORAS * 60 * 60);
}

export async function esAdmin(request, env) {
  const payload = await verifyToken(env, getCookie(request, ADMIN_COOKIE));
  return !!(payload && payload.rol === 'admin');
}

// ---------------------------------------------------------------------------
// Base de datos: esquema y carga inicial
// ---------------------------------------------------------------------------

let schemaReady = null;

async function crearEsquema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS config (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS prizes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre TEXT NOT NULL,
      tipo TEXT NOT NULL CHECK (tipo IN ('producto','ticket','ronda','nada')),
      peso REAL NOT NULL DEFAULT 0,
      tope_diario INTEGER,
      activo INTEGER NOT NULL DEFAULT 1,
      orden INTEGER NOT NULL DEFAULT 0,
      actualizado_en TEXT NOT NULL DEFAULT ''
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS participants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      telefono TEXT NOT NULL UNIQUE,
      nombre TEXT NOT NULL,
      creado_en TEXT NOT NULL,
      ultima_visita TEXT NOT NULL,
      giros_totales INTEGER NOT NULL DEFAULT 0,
      premios_ganados INTEGER NOT NULL DEFAULT 0,
      producto_ganado INTEGER NOT NULL DEFAULT 0,
      ultimo_producto_en TEXT
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS daily_plays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      participant_id INTEGER NOT NULL,
      dia TEXT NOT NULL,
      giros_usados INTEGER NOT NULL DEFAULT 0,
      giros_extra INTEGER NOT NULL DEFAULT 0,
      premios_ganados INTEGER NOT NULL DEFAULT 0,
      UNIQUE (participant_id, dia)
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS spins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      participant_id INTEGER NOT NULL,
      dia TEXT NOT NULL,
      prize_id INTEGER,
      prize_nombre TEXT NOT NULL,
      prize_tipo TEXT NOT NULL,
      otorgado INTEGER NOT NULL DEFAULT 1,
      creado_en TEXT NOT NULL
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_spins_dia ON spins (dia)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_spins_participant ON spins (participant_id)'),
    db.prepare('CREATE INDEX IF NOT EXISTS idx_daily_participant ON daily_plays (participant_id)'),
  ]);

  const now = new Date().toISOString();
  const seed = [];
  for (const [key, value] of Object.entries(CONFIG_DEFAULTS)) {
    seed.push(
      db.prepare('INSERT OR IGNORE INTO config (key, value) VALUES (?, ?)').bind(key, value)
    );
  }
  for (const p of PREMIOS_INICIALES) {
    seed.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO prizes (id, nombre, tipo, peso, tope_diario, activo, orden, actualizado_en)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .bind(p.id, p.nombre, p.tipo, p.peso, p.tope_diario, p.orden, now)
    );
  }
  // La marca "seeded" se inserta al final, en el mismo lote atómico.
  seed.push(db.prepare("INSERT OR IGNORE INTO config (key, value) VALUES ('seeded', '1')"));
  await db.batch(seed);
}

export async function ensureSchema(env) {
  if (!env.DB) {
    throw new ApiError(500, 'db_no_configurada', 'La base de datos no está configurada.');
  }
  if (!schemaReady) {
    schemaReady = crearEsquema(env.DB).catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
}

export async function getConfig(env) {
  const res = await env.DB.prepare('SELECT key, value FROM config').all();
  const map = { ...CONFIG_DEFAULTS };
  for (const row of res.results || []) map[row.key] = row.value;

  const giros_base = clampInt(map.giros_base, 1, 10, 2);
  // El total diario nunca pasa de los giros base más una ronda extra.
  const max_giros_dia = clampInt(map.max_giros_dia, giros_base, giros_base + MAX_RONDAS_EXTRA, giros_base + MAX_RONDAS_EXTRA);

  return {
    negocio_nombre: String(map.negocio_nombre || CONFIG_DEFAULTS.negocio_nombre).slice(0, 80),
    sorteo_texto: String(map.sorteo_texto || CONFIG_DEFAULTS.sorteo_texto).slice(0, 80),
    giros_base,
    max_giros_dia,
  };
}

// Lista de premios activos en el orden de la ruleta.
// Siempre incluye un premio "nada" (aunque en la base no esté activo) para
// que la rueda y el algoritmo tengan dónde caer cuando un premio está bloqueado.
export async function getPremiosRuleta(env) {
  const res = await env.DB.prepare(
    'SELECT id, nombre, tipo, peso, tope_diario, activo, orden FROM prizes WHERE activo = 1 ORDER BY orden ASC, id ASC'
  ).all();
  const premios = (res.results || []).map((p) => ({ ...p, id: p.id ?? null }));
  if (!premios.some((p) => p.tipo === 'nada')) {
    premios.push({
      id: null,
      nombre: 'Sigue participando',
      tipo: 'nada',
      peso: 0,
      tope_diario: null,
      activo: 1,
      orden: 9999,
    });
  }
  return premios;
}

export function calcGiros(config, daily) {
  const extra = Math.min(Number(daily?.giros_extra) || 0, MAX_RONDAS_EXTRA);
  const usados = Number(daily?.giros_usados) || 0;
  const total = Math.min(config.giros_base + extra, config.max_giros_dia);
  return {
    usados,
    total_hoy: Math.max(total, usados),
    disponibles: Math.max(0, total - usados),
    base: config.giros_base,
    max: config.max_giros_dia,
  };
}

export async function estadoParticipante(env, participante, day) {
  const [config, daily, premios] = await Promise.all([
    getConfig(env),
    env.DB.prepare('SELECT * FROM daily_plays WHERE participant_id = ? AND dia = ?')
      .bind(participante.id, day)
      .first(),
    getPremiosRuleta(env),
  ]);
  const giros = calcGiros(config, daily);
  return {
    participante: { nombre: participante.nombre, telefono: participante.telefono },
    giros,
    premios: premios.map((p) => ({ id: p.id, nombre: p.nombre, tipo: p.tipo })),
    config: {
      negocio_nombre: config.negocio_nombre,
      sorteo_texto: config.sorteo_texto,
    },
    terminado: giros.disponibles === 0,
  };
}

// ---------------------------------------------------------------------------
// Algoritmo de premios
// ---------------------------------------------------------------------------

/**
 * Elige el premio del giro actual.
 * `daily` debe venir ya con el giro reclamado (giros_usados incrementado).
 */
export async function elegirPremio(env, participante, daily, config, day, nowIso) {
  const premios = await getPremiosRuleta(env);

  // Premios ganados hoy por premio (para topes diarios).
  const winsRes = await env.DB.prepare(
    'SELECT prize_id, COUNT(*) AS n FROM spins WHERE dia = ? AND otorgado = 1 GROUP BY prize_id'
  )
    .bind(day)
    .all();
  const winsPorPremio = new Map();
  for (const row of winsRes.results || []) winsPorPremio.set(row.prize_id, Number(row.n) || 0);

  // Regla fija: máximo 5 premios de producto en las últimas 100 jugadas.
  const ultimasRes = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM (SELECT prize_tipo FROM spins WHERE otorgado = 1 ORDER BY id DESC LIMIT 100) WHERE prize_tipo = 'producto'"
  ).first();
  const productosUltimas100 = Number(ultimasRes?.n) || 0;

  // Historial de la persona: días seguidos anteriores en que jugó y no ganó nada.
  const histRes = await env.DB.prepare(
    'SELECT dia, premios_ganados FROM daily_plays WHERE participant_id = ? AND dia < ? AND giros_usados > 0 ORDER BY dia DESC LIMIT 10'
  )
    .bind(participante.id, day)
    .all();
  let rachaSinGanar = 0;
  for (const row of histRes.results || []) {
    if ((Number(row.premios_ganados) || 0) > 0) break;
    rachaSinGanar += 1;
  }
  const factorSuerte = 1 + SUERTE_INCREMENTO * Math.min(rachaSinGanar, SUERTE_MAX_DIAS);

  // Si ya ganó un producto hace poco, su probabilidad de producto baja temporalmente.
  const penalizadoProducto = !!(
    participante.ultimo_producto_en &&
    Date.parse(nowIso) - Date.parse(participante.ultimo_producto_en) <
      PRODUCTO_DIAS_PENALIZACION * 24 * 60 * 60 * 1000
  );
  const factorProducto = penalizadoProducto ? PRODUCTO_FACTOR : 1;

  // ¿Una ronda extra todavía le daría un giro válido a esta persona?
  // Solo se puede ganar una ronda extra por día y debe caber en el máximo diario.
  const extraActual = Number(daily.giros_extra) || 0;
  const permitidosSiRonda = Math.min(
    config.giros_base + extraActual + 1,
    config.max_giros_dia,
    config.giros_base + MAX_RONDAS_EXTRA
  );
  const rondaSirve =
    extraActual < MAX_RONDAS_EXTRA && permitidosSiRonda > (Number(daily.giros_usados) || 0);

  let redirigidoANada = 0;
  const efectivos = [];

  for (const p of premios) {
    let w = Math.max(0, Number(p.peso) || 0);
    if (p.tipo === 'nada') {
      efectivos.push({ premio: p, peso: w });
      continue;
    }

    const tope = p.tope_diario == null ? null : Number(p.tope_diario);
    const ganadosHoy = winsPorPremio.get(p.id) || 0;
    let bloqueado = tope !== null && tope > 0 && ganadosHoy >= tope;

    if (p.tipo === 'producto') {
      if (productosUltimas100 >= PRODUCTO_MAX_POR_100) bloqueado = true;
      if (!bloqueado) w *= factorProducto;
    } else if (p.tipo === 'ronda') {
      if (!rondaSirve) bloqueado = true;
      if (!bloqueado) w *= factorSuerte;
    } else if (p.tipo === 'ticket') {
      if (!bloqueado) w *= factorSuerte;
    }

    if (bloqueado) {
      // Su probabilidad pasa a "Sigue participando".
      redirigidoANada += w;
      w = 0;
    }
    efectivos.push({ premio: p, peso: w });
  }

  let total = 0;
  for (const e of efectivos) {
    if (e.premio.tipo === 'nada') e.peso += redirigidoANada;
    total += e.peso;
  }

  let indice = -1;
  if (total > 0) {
    let r = Math.random() * total;
    for (let i = 0; i < efectivos.length; i++) {
      r -= efectivos[i].peso;
      if (r < 0) {
        indice = i;
        break;
      }
    }
  }
  if (indice < 0) {
    indice = efectivos.findIndex((e) => e.premio.tipo === 'nada');
    if (indice < 0) {
      efectivos.push({ premio: premios[premios.length - 1], peso: 1 });
      indice = efectivos.length - 1;
    }
  }

  return {
    premio: efectivos[indice].premio,
    indice,
    premios: premios.map((p) => ({ id: p.id, nombre: p.nombre, tipo: p.tipo })),
    debug: {
      productosUltimas100,
      rachaSinGanar,
      factorSuerte,
      factorProducto,
      rondaSirve,
    },
  };
}

// ---------------------------------------------------------------------------
// Guardas de administrador
// ---------------------------------------------------------------------------

export async function adminGuard(request, env) {
  await ensureSchema(env);
  requireSecret(env);
  if (!(await esAdmin(request, env))) {
    throw new ApiError(401, 'no_autorizado', 'Inicia sesión de administrador.');
  }
}

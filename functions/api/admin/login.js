import {
  ApiError,
  ensureSchema,
  checkAdminPassword,
  crearSesionAdmin,
  json,
  toErrorResponse,
  methodNotAllowed,
} from '../../../lib/core.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return methodNotAllowed(['POST']);
  try {
    await ensureSchema(env);
    let body;
    try {
      body = await request.json();
    } catch {
      throw new ApiError(400, 'datos_invalidos', 'Escribe la clave de administrador.');
    }
    const ok = await checkAdminPassword(env, body?.password);
    if (!ok) {
      throw new ApiError(401, 'clave_incorrecta', 'La clave no es correcta.');
    }
    const cookie = await crearSesionAdmin(request, env);
    return json({ ok: true }, 200, { 'set-cookie': cookie });
  } catch (err) {
    return toErrorResponse(err);
  }
}

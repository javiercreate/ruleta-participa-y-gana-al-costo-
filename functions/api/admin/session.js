import {
  ensureSchema,
  esAdmin,
  json,
  toErrorResponse,
  methodNotAllowed,
} from '../../../lib/core.js';

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'GET') return methodNotAllowed(['GET']);
  try {
    await ensureSchema(env);
    const admin = await esAdmin(request, env);
    return json({ ok: true, admin });
  } catch (err) {
    return toErrorResponse(err);
  }
}

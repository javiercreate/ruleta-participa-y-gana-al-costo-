import {
  ADMIN_COOKIE,
  clearCookie,
  json,
  toErrorResponse,
  methodNotAllowed,
} from '../../../lib/core.js';

export async function onRequest(context) {
  const { request } = context;
  if (request.method !== 'POST') return methodNotAllowed(['POST']);
  try {
    return json({ ok: true }, 200, { 'set-cookie': clearCookie(request, ADMIN_COOKIE) });
  } catch (err) {
    return toErrorResponse(err);
  }
}

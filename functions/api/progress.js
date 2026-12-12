const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_SESSIONS = 500;

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  if (url.pathname !== '/api/progress') {
    return new Response('Not found', { status: 404 });
  }

  if (request.method !== 'GET' && request.method !== 'POST') {
    return new Response('Method not allowed', {
      status: 405,
      headers: { Allow: 'GET, POST' }
    });
  }

  if (request.method === 'POST') {
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
      return new Response('Expected JSON', { status: 415 });
    }

    let ids;
    try {
      ids = await request.json();
    } catch {
      return new Response('Invalid session IDs', { status: 400 });
    }

    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_SESSIONS || !ids.every((id) => typeof id === 'string' && SESSION_ID.test(id))) {
      return new Response('Invalid session IDs', { status: 400 });
    }

    await env.DB.batch(ids.map((id) => env.DB.prepare(
      'INSERT OR IGNORE INTO sessions (id) VALUES (?)'
    ).bind(id)));
  }

  const result = await env.DB.prepare('SELECT id FROM sessions ORDER BY id').all();
  return Response.json(result.results.map((row) => row.id), {
    headers: { 'Cache-Control': 'no-store' }
  });
}

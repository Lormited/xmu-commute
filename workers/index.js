export default {
  async fetch(request, env) {
    const rollcallId = new URL(request.url).pathname.slice(1);
    if (!rollcallId || rollcallId.includes('/')) return new Response('Not Found', { status: 404 });

    if (request.method === 'POST') {
      const body = await request.json().catch(() => null);
      const { courseName, code, attendanceStartAt } = body ?? {};
      if (
        typeof courseName !== 'string' || !courseName.trim() ||
        typeof code !== 'string' || !/^\d{4}$/.test(code) ||
        typeof attendanceStartAt !== 'string' || !attendanceStartAt.trim()
      ) {
        return new Response('Invalid attendance data', { status: 400 });
      }

      await env.DB.prepare(
        'INSERT OR IGNORE INTO attendance_codes (rollcall_id, course_name, code, attendance_start_at) VALUES (?, ?, ?, ?)'
      )
        .bind(rollcallId, courseName, code, attendanceStartAt)
        .run();
      return new Response(null, { status: 204 });
    }

    if (request.method === 'GET') {
      const row = await env.DB.prepare(
        'SELECT code FROM attendance_codes WHERE rollcall_id = ?'
      )
        .bind(rollcallId)
        .first();
      return row
        ? Response.json({ code: row.code })
        : new Response('Not Found', { status: 404 });
    }

    return new Response('Method Not Allowed', { status: 405 });
  },
};

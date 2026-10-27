export const corsHeaders: Record<string, string> = {
  'access-control-allow-origin': 'https://app.tidewater.example',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, authorization',
};

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...corsHeaders },
  });
}

export function badRequest(message: string): Response {
  return json({ error: message }, 400);
}

export function notFound(): Response {
  return json({ error: 'No route matches this path.' }, 404);
}

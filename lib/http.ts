export function json(data: unknown, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers);
  headers.set("content-type", "application/json");
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function error(status: number, message: string): Response {
  return json({ error: message }, { status });
}

export const badRequest = (message: string) => error(400, message);
export const unauthorized = (message = "unauthorized") => error(401, message);
export const forbidden = (message = "forbidden") => error(403, message);
export const notFound = (message = "not found") => error(404, message);
export const conflict = (message: string) => error(409, message);

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

import { json } from "../../../lib/http.ts";

export async function GET() {
  return json({ ok: true });
}

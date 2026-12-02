/**
 * Parse a WhatsApp command message. Returns null for plain messages.
 * A command starts with "/" followed by a word, e.g. "/bind 2".
 */
export function parseCommand(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed.startsWith("/")) return null;
  const match = trimmed.match(/^\/([a-z]+)(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  return { name: match[1].toLowerCase(), arg: (match[2] ?? "").trim() };
}

export const HELP_TEXT = [
  "*WhatsApp → OpenCode bridge*",
  "",
  "/help — this help",
  "/status — bridge, WhatsApp and session status",
  "/sessions — list recent OpenCode sessions",
  "/bind <number or session id> — bind this chat to a session",
  "/new [title] — create and bind a new session",
  "/unbind — remove the binding",
  "/model — show the model of the bound session",
  "/model <provider/model> — switch the model",
  "/models — list available models",
  "/stop — abort the running prompt",
  "",
  "A plain message goes to the bound session as a prompt.",
  "While OpenCode asks for permission, reply yes or no.",
].join("\n");

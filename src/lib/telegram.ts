/**
 * Telegram delivery channel — completely free to run (Telegram Bot API has no
 * usage cost). Used to send exported lists straight to a chat as a file, which
 * also gives users a download path that browser sandboxes cannot block.
 */

const API = "https://api.telegram.org";

export interface TelegramChat {
  id: string;
  type: string;
  title: string;
  username: string | null;
}

export interface TelegramResult {
  ok: boolean;
  message: string;
  detail?: string;
  messageId?: number | null;
  chats?: TelegramChat[];
}

interface TelegramEnvelope {
  ok?: boolean;
  result?: unknown;
  description?: string;
  error_code?: number;
}

export function maskToken(token: string): string {
  const clean = token.trim();
  if (clean.length <= 10) return "••••••";
  return `${clean.slice(0, 6)}••••${clean.slice(-4)}`;
}

export interface TelegramCredentials {
  token: string;
  chatId: string;
}

/** Resolves credentials from saved settings, then environment fallbacks. */
export function resolveTelegram(
  saved?: { token?: string | null; chatId?: string | null } | null,
): TelegramCredentials | null {
  const token = (saved?.token ?? process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
  const chatId = (saved?.chatId ?? process.env.TELEGRAM_CHAT_ID ?? "").trim();
  if (!token) return null;
  return { token, chatId };
}

function friendlyError(description: string, status: number): { message: string; detail: string } {
  const lower = description.toLowerCase();
  if (status === 401 || lower.includes("unauthorized")) {
    return {
      message: "Telegram rejected the bot token (401 Unauthorized).",
      detail: "Copy the token exactly from @BotFather → /mybots → API Token. Tokens look like 123456789:AAExxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.",
    };
  }
  if (lower.includes("chat not found")) {
    return {
      message: "Telegram could not find that chat id.",
      detail: "Open your bot in Telegram and press Start (or add the bot to the group), then use “Find chat IDs” to copy the numeric id. Group ids start with a minus sign.",
    };
  }
  if (lower.includes("bot was blocked") || lower.includes("user is deactivated")) {
    return { message: "The recipient blocked this bot or the account is deactivated.", detail: description };
  }
  if (lower.includes("chat_id is empty")) {
    return { message: "No chat id configured.", detail: "Add the chat id (or press Start on the bot and use Find chat IDs)." };
  }
  if (status === 429) {
    return { message: "Telegram rate limit reached.", detail: "Wait a minute and send again — your list was not delivered." };
  }
  return { message: `Telegram error (HTTP ${status}): ${description}`, detail: description };
}

async function callTelegram(
  token: string,
  method: string,
  body?: FormData | Record<string, unknown>,
): Promise<{ data: TelegramEnvelope; status: number }> {
  const init: RequestInit = { method: "POST", cache: "no-store" };
  if (body instanceof FormData) {
    init.body = body;
  } else {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body ?? {});
  }
  try {
    const res = await fetch(`${API}/bot${token}/${method}`, {
      ...init,
      signal: AbortSignal.timeout(25_000),
    });
    const text = await res.text();
    let data: TelegramEnvelope = {};
    try {
      data = text ? (JSON.parse(text) as TelegramEnvelope) : {};
    } catch {
      data = { ok: false, description: text.slice(0, 200) };
    }
    return { data, status: res.status };
  } catch (error) {
    return {
      data: { ok: false, description: `Network error reaching api.telegram.org: ${(error as Error).message}` },
      status: 0,
    };
  }
}

/** Verifies the bot token with getMe and returns the bot identity. */
export async function checkTelegramBot(token: string): Promise<TelegramResult> {
  if (!/^\d{5,}:[A-Za-z0-9_-]{15,}$/.test(token.trim())) {
    return {
      ok: false,
      message: "That does not look like a bot token.",
      detail: "Bot tokens look like 123456789:AAExxxxxxxxxxxxxxxxxxxxxxxxxxxxxx — copy one from @BotFather.",
    };
  }
  const { data, status } = await callTelegram(token, "getMe");
  if (data.ok === true) {
    const bot = (data.result ?? {}) as { username?: string; first_name?: string };
    return {
      ok: true,
      message: `Connected to @${bot.username ?? "bot"}${bot.first_name ? ` (${bot.first_name})` : ""}.`,
    };
  }
  const friendly = friendlyError(data.description ?? "Unknown error", status);
  return { ok: false, message: friendly.message, detail: friendly.detail };
}

/** getUpdates-based chat discovery — free, and no need for a third-party bot. */
export async function discoverTelegramChats(token: string): Promise<TelegramResult> {
  const { data, status } = await callTelegram(token, "getUpdates", { timeout: 0, limit: 100, allowed_updates: ["message", "channel_post", "my_chat_member"] });
  if (data.ok !== true) {
    const friendly = friendlyError(data.description ?? "Unknown error", status);
    return { ok: false, message: friendly.message, detail: friendly.detail };
  }
  const updates = Array.isArray(data.result) ? (data.result as Array<Record<string, unknown>>) : [];
  const seen = new Map<string, TelegramChat>();
  for (const update of updates) {
    for (const key of ["message", "channel_post", "my_chat_member", "edited_message"]) {
      const payload = update[key] as Record<string, unknown> | undefined;
      const chat = payload?.chat as Record<string, unknown> | undefined;
      if (!chat || chat.id === undefined) continue;
      const id = String(chat.id);
      seen.set(id, {
        id,
        type: String(chat.type ?? "private"),
        title: String(chat.title ?? [chat.first_name, chat.last_name].filter(Boolean).join(" ") ?? chat.username ?? id),
        username: chat.username ? String(chat.username) : null,
      });
    }
  }
  const chats = [...seen.values()];
  if (chats.length === 0) {
    return {
      ok: false,
      message: "No chats found yet.",
      detail:
        "Open your bot in Telegram, press Start (or type /start and send a message), then press “Find chat IDs” again. For groups, add the bot to the group first.",
      chats: [],
    };
  }
  return { ok: true, message: `Found ${chats.length} chat${chats.length === 1 ? "" : "s"}.`, chats };
}

/** Sends one test message to prove the token + chat id pair works. */
export async function sendTelegramTest(payload: TelegramCredentials): Promise<TelegramResult> {
  if (!payload.chatId) {
    return { ok: false, message: "Add a chat id first.", detail: "Use “Find chat IDs” after pressing Start in your bot chat." };
  }
  const { data, status } = await callTelegram(payload.token, "sendMessage", {
    chat_id: payload.chatId,
    text: [
      "✅ Mail Checker connected",
      "",
      "Exports from your workspace will arrive in this chat as CSV files.",
      `Tested ${new Date().toUTCString()}`,
    ].join("\n"),
    disable_web_page_preview: true,
  });
  if (data.ok === true) {
    const result = (data.result ?? {}) as { message_id?: number };
    return { ok: true, message: "Test message delivered — check Telegram.", messageId: result.message_id ?? null };
  }
  const friendly = friendlyError(data.description ?? "Unknown error", status);
  return { ok: false, message: friendly.message, detail: friendly.detail };
}

export interface SendFilePayload {
  token: string;
  chatId: string;
  filename: string;
  content: string;
  caption: string;
}

/** Uploads the export as a Telegram document (sendDocument). */
export async function sendTelegramDocument({ token, chatId, filename, content, caption }: SendFilePayload): Promise<TelegramResult> {
  if (!chatId) {
    return { ok: false, message: "No Telegram chat id configured.", detail: "Save a chat id in the delivery panel first." };
  }
  const form = new FormData();
  form.append("chat_id", chatId);
  form.append("caption", caption.slice(0, 1000));
  form.append("document", new Blob([content], { type: "text/csv;charset=utf-8" }), filename);

  const { data, status } = await callTelegram(token, "sendDocument", form);
  if (data.ok === true) {
    const result = (data.result ?? {}) as { message_id?: number };
    return { ok: true, message: `Sent ${filename} to Telegram.`, messageId: result.message_id ?? null };
  }
  const friendly = friendlyError(data.description ?? "Unknown error", status);
  return { ok: false, message: friendly.message, detail: friendly.detail };
}

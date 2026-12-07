import type { TelegramSettings } from "@/lib/types";
import { maskToken } from "@/lib/telegram";

export interface TelegramRowShape {
  label: string;
  token: string | null;
  chatId: string | null;
  status: string;
  statusMessage: string | null;
  lastCheckedAt: Date | null;
}

/** Maps a stored integration row (or nothing) into the masked client shape. */
export function telegramSettings(row?: TelegramRowShape): TelegramSettings {
  const envToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const envChat = process.env.TELEGRAM_CHAT_ID?.trim();
  const token = row?.token?.trim() || envToken || "";
  const chatId = row?.chatId?.trim() || envChat || "";
  const source: TelegramSettings["source"] = row?.token ? "saved" : envToken ? "env" : "none";
  return {
    configured: Boolean(token),
    source,
    label: row?.label ?? "Telegram bot",
    maskedToken: token ? maskToken(token) : null,
    chatId: chatId || null,
    status: (row?.status as TelegramSettings["status"]) ?? "unchecked",
    statusMessage: row?.statusMessage ?? null,
    lastCheckedAt: row?.lastCheckedAt ? row.lastCheckedAt.toISOString() : null,
  };
}

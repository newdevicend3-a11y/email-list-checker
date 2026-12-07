import { eq } from "drizzle-orm";
import { db } from "@/db";
import { integrations } from "@/db/schema";
import { telegramSettings } from "@/lib/telegram-settings";
import { checkTelegramBot, discoverTelegramChats, sendTelegramTest } from "@/lib/telegram";

export const dynamic = "force-dynamic";

type Body = {
  token?: string;
  chatId?: string;
  label?: string;
  action?: "save" | "test" | "clear";
};

/** Saves the free Telegram delivery channel and optionally proves it works. */
export async function POST(request: Request) {
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const action = body.action ?? "save";
  const [existing] = await db.select().from(integrations).where(eq(integrations.kind, "telegram")).limit(1);

  if (action === "clear") {
    if (existing) await db.delete(integrations).where(eq(integrations.kind, "telegram"));
    return Response.json({ telegram: telegramSettings(undefined), message: "Telegram settings cleared." });
  }

  const token = (body.token ?? existing?.token ?? "").trim();
  const chatId = (body.chatId ?? existing?.chatId ?? "").trim();
  if (!token) return Response.json({ error: "Paste your Telegram bot token first." }, { status: 400 });

  const bot = await checkTelegramBot(token);
  if (!bot.ok) {
    return Response.json({ error: bot.message, detail: bot.detail }, { status: 400 });
  }

  let chatMessage = "";
  let status: "valid" | "error" = "valid";
  if (chatId) {
    const test = await sendTelegramTest({ token, chatId });
    if (!test.ok) {
      status = "error";
      chatMessage = test.message;
    } else {
      chatMessage = test.message;
    }
  } else {
    const chats = await discoverTelegramChats(token);
    if (chats.chats && chats.chats.length > 0) {
      chatMessage = `${bot.message} ${chats.message} Copy a chat id below, then test again.`;
    } else {
      chatMessage = `${bot.message} ${chats.message}`;
    }
  }

  const values = {
    kind: "telegram",
    token,
    chatId: chatId || null,
    label: (body.label ?? existing?.label ?? "Telegram bot").slice(0, 80),
    enabled: "true",
    status,
    statusMessage: status === "valid" ? bot.message : chatMessage,
    lastCheckedAt: new Date(),
    updatedAt: new Date(),
  };

  if (existing) {
    await db.update(integrations).set(values).where(eq(integrations.kind, "telegram"));
  } else {
    await db.insert(integrations).values(values);
  }

  const [saved] = await db.select().from(integrations).where(eq(integrations.kind, "telegram")).limit(1);
  return Response.json({
    telegram: telegramSettings(saved),
    message: chatMessage || bot.message,
    testOk: status === "valid",
  });
}

/** Chat id discovery via getUpdates — free and works for groups/channels. */
export async function PUT() {
  const [existing] = await db.select().from(integrations).where(eq(integrations.kind, "telegram")).limit(1);
  const token = existing?.token?.trim() || process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) return Response.json({ error: "Save a bot token first." }, { status: 400 });
  const discovery = await discoverTelegramChats(token);
  return Response.json({ ...discovery }, { status: discovery.ok ? 200 : 422 });
}

"use client";

import { useState } from "react";
import type { DeliveryRecord, TelegramChatRecord, TelegramSettings } from "@/lib/types";
import type { Notice } from "@/components/results-panel";
import { Badge, BTN_GHOST, BTN_PRIMARY, BTN_SECONDARY, Card, cn, Dot, Icon, INPUT, Spinner, StepHeader } from "@/components/ui";

interface Props {
  telegram: TelegramSettings | null;
  deliveries: DeliveryRecord[];
  busy: boolean;
  sending: boolean;
  chats: TelegramChatRecord[];
  discoveryMessage: Notice | null;
  autoSend: boolean;
  onToggleAutoSend: (value: boolean) => void;
  onSave: (token: string, chatId: string) => Promise<boolean>;
  onDiscover: () => Promise<void>;
  onTest: () => Promise<void>;
  onClear: () => Promise<void>;
  hasJob: boolean;
  filteredCount: number;
  totalCount: number;
  onSend: (scope: "filtered" | "all", format: "csv" | "emails") => Promise<void>;
}

export default function DeliveryPanel(props: Props) {
  const {
    telegram,
    deliveries,
    busy,
    sending,
    chats,
    discoveryMessage,
    autoSend,
    onToggleAutoSend,
    onSave,
    onDiscover,
    onTest,
    onClear,
    hasJob,
    filteredCount,
    totalCount,
    onSend,
  } = props;

  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const [chatDraft, setChatDraft] = useState<string | null>(null);
  const [format, setFormat] = useState<"csv" | "emails">("csv");
  const [showToken, setShowToken] = useState(false);

  // Draft wins when the user has typed; otherwise mirror the saved chat id.
  const chatId = chatDraft ?? telegram?.chatId ?? "";
  const setChatId = (value: string) => setChatDraft(value);

  const connected = Boolean(telegram?.configured);
  const ready = connected && Boolean(telegram?.chatId) && telegram?.status !== "invalid";

  return (
    <Card>
      <StepHeader
        title="Send to Telegram"
        subtitle="Free delivery channel — no email provider, no per-message cost."
        right={
          <Badge tone={ready ? "ok" : connected ? "warn" : "neutral"}>
            <Dot tone={ready ? "ok" : connected ? "warn" : "neutral"} />
            {ready ? "Connected" : connected ? "Needs chat id" : "Not set up"}
          </Badge>
        }
      />

      <div className="space-y-2.5 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="ok">
            <Icon name="spark" className="size-3" /> $0 per export
          </Badge>
          <Badge tone="neutral">Bot API</Badge>
          <Badge tone="neutral">CSV or plain list</Badge>
          {telegram?.maskedToken && <Badge tone="info"><Icon name="key" className="size-3" /> {telegram.maskedToken}</Badge>}
        </div>

        {!connected ? (
          <ol className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-[11px] leading-relaxed text-slate-600">
            <li>
              <span className="font-semibold text-slate-800">1.</span> In Telegram open{" "}
              <a href="https://t.me/BotFather" target="_blank" rel="noreferrer" className="font-medium text-emerald-700 underline decoration-emerald-300 underline-offset-2">
                @BotFather
              </a>{" "}
              → <span className="mono">/newbot</span> → copy the token.
            </li>
            <li>
              <span className="font-semibold text-slate-800">2.</span> Paste the token below and save — we verify it with{" "}
              <span className="mono">getMe</span>.
            </li>
            <li>
              <span className="font-semibold text-slate-800">3.</span> Press <b>Start</b> in your bot chat, hit{" "}
              <b>Find chat IDs</b>, then send your first export.
            </li>
          </ol>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
            <Icon name="globe" className="size-3.5 text-emerald-600" />
            <span>
              Destination chat: <span className="mono text-slate-700">{telegram?.chatId ?? "not set"}</span>
            </span>
            {telegram?.statusMessage && (
              <span className="line-clamp-1 w-full text-slate-400" title={telegram.statusMessage}>
                {telegram.statusMessage}
              </span>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className={cn(BTN_SECONDARY, "w-full justify-between py-1.5 text-xs")}
        >
          <span className="inline-flex items-center gap-1.5">
            <Icon name="key" className="size-3.5 text-slate-400" />
            {connected ? "Bot settings" : "Connect a bot"}
          </span>
          <Icon name="chevron" className={cn("size-3.5 text-slate-400 transition", open && "rotate-180")} />
        </button>

        {open && (
          <div className="animate-rise space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
            <input
              value={token}
              onChange={(event) => setToken(event.target.value)}
              type={showToken ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              placeholder={connected ? "Paste a new token to replace the saved one" : "123456789:AAE… bot token"}
              className={cn(INPUT, "mono py-1.5 text-[11.5px]")}
              disabled={busy}
            />
            <div className="flex gap-1.5">
              <input
                value={chatId}
                onChange={(event) => setChatId(event.target.value)}
                placeholder="Chat id (e.g. 123456789 or -100…)"
                className={cn(INPUT, "mono py-1.5 text-[11.5px]")}
                disabled={busy}
              />
              <button type="button" className={cn(BTN_GHOST, "border border-slate-200 px-2")} onClick={() => setShowToken((value) => !value)}>
                {showToken ? "Hide" : "Show"}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                className={cn(BTN_PRIMARY, "px-2.5 py-1.5 text-xs")}
                disabled={busy || (!token.trim() && !connected)}
                onClick={async () => {
                  const ok = await onSave(token, chatId);
                  if (ok) setToken("");
                }}
              >
                {busy ? <Spinner className="size-3.5" /> : <Icon name="check" className="size-3.5" />}
                Save &amp; test
              </button>
              <button type="button" className={cn(BTN_SECONDARY, "px-2.5 py-1.5 text-xs")} disabled={busy || !connected} onClick={onDiscover}>
                {busy ? <Spinner className="size-3.5" /> : <Icon name="search" className="size-3.5" />}
                Find chat IDs
              </button>
              <button type="button" className={cn(BTN_SECONDARY, "px-2.5 py-1.5 text-xs")} disabled={busy || !connected} onClick={onTest}>
                <Icon name="play" className="size-3.5" /> Test message
              </button>
              {connected && (
                <button type="button" className={cn(BTN_GHOST, "text-rose-500 hover:text-rose-600")} disabled={busy} onClick={onClear}>
                  <Icon name="trash" className="size-3" /> Disconnect
                </button>
              )}
            </div>
            {discoveryMessage && (
              <p
                className={cn(
                  "rounded-md border px-2 py-1.5 text-[11px] leading-relaxed",
                  discoveryMessage.tone === "ok"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : discoveryMessage.tone === "bad"
                      ? "border-rose-200 bg-rose-50 text-rose-700"
                      : "border-amber-200 bg-amber-50 text-amber-700",
                )}
              >
                {discoveryMessage.message}
              </p>
            )}
            {chats.length > 0 && (
              <div className="space-y-1">
                <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Detected chats</p>
                {chats.map((chat) => (
                  <button
                    key={chat.id}
                    type="button"
                    onClick={() => setChatId(chat.id)}
                    className="flex w-full items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2 py-1 text-left text-[11px] hover:border-emerald-300 hover:bg-emerald-50/60"
                  >
                    <span className="truncate text-slate-700">
                      {chat.title} <span className="text-slate-400">· {chat.type}</span>
                    </span>
                    <span className="mono shrink-0 text-slate-500">{chat.id}</span>
                  </button>
                ))}
                <p className="text-[10px] text-slate-400">Tap a chat to fill the chat id, then Save &amp; test.</p>
              </div>
            )}
          </div>
        )}

        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Send now</span>
            <select
              value={format}
              onChange={(event) => setFormat(event.target.value === "emails" ? "emails" : "csv")}
              className="rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[11px] text-slate-600 outline-none focus:border-emerald-400"
              disabled={sending}
            >
              <option value="csv">CSV report</option>
              <option value="emails">Plain email list (.txt)</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              className={cn(BTN_PRIMARY, "py-1.5 text-xs")}
              disabled={!ready || sending || !hasJob || filteredCount === 0}
              onClick={() => void onSend("filtered", format)}
            >
              {sending ? <Spinner className="size-3.5" /> : <Icon name="mail" className="size-3.5" />}
              Filtered ({filteredCount})
            </button>
            <button
              type="button"
              className={cn(BTN_SECONDARY, "py-1.5 text-xs")}
              disabled={!ready || sending || !hasJob || totalCount === 0}
              onClick={() => void onSend("all", format)}
            >
              {sending ? <Spinner className="size-3.5" /> : <Icon name="download" className="size-3.5" />}
              All ({totalCount})
            </button>
          </div>
          <label className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-500">
            <input type="checkbox" checked={autoSend} onChange={(event) => onToggleAutoSend(event.target.checked)} className="size-3.5 accent-emerald-600" />
            Auto-send the full list to Telegram after every run
          </label>
          {!ready && (
            <p className="mt-1.5 text-[10.5px] leading-relaxed text-slate-400">
              Connect a bot and save a chat id to enable sending. Telegram delivery is free; files arrive as a CSV you can
              forward, open or re-upload anywhere.
            </p>
          )}
        </div>

        {deliveries.length > 0 && (
          <div className="space-y-1">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-400">Recent deliveries</p>
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {deliveries.slice(0, 5).map((entry) => (
                <li key={entry.id} className="flex items-start gap-2 px-2 py-1.5">
                  <Dot tone={entry.status === "sent" ? "ok" : "bad"} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-medium text-slate-700">
                      {entry.rowCount} address{entry.rowCount === 1 ? "" : "es"} · {entry.format === "emails" ? "plain list" : "CSV"}
                    </p>
                    <p className="truncate text-[10px] text-slate-400" title={entry.detail ?? ""}>
                      {entry.status === "sent" ? "Delivered" : entry.detail ?? "Failed"} · {new Date(entry.createdAt).toLocaleString()}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}

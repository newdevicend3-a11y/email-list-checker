import type { Metadata } from "next";
import type { ReactNode } from "react";
import EmojiBackground from "@/components/emoji-background";
import "./globals.css";

export const metadata: Metadata = {
  title: "Mail Checker — DNS + provider verification",
  description:
    "Validate email lists with MX, SPF and DMARC DNS checks and server-side provider APIs. Multi-key rotation, filters, free Telegram delivery and CSV export.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#f7f9fc] text-slate-700 antialiased">
        <EmojiBackground />
        {children}
      </body>
    </html>
  );
}

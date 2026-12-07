/**
 * Lightweight, JS-free repeating background: envelopes drift along sorting lanes
 * and flash a tick as they get checked. Pure CSS transforms on a handful of
 * glyphs, hidden from assistive tech and pointer events.
 */

const Lanes = [
  { items: ["✉️", "✓", "📨", "✉️", "📬", "✓", "📧", "✉️"], className: "lane-right", size: "text-[34px]", opacity: "opacity-[0.45]" },
  { items: ["📧", "⚠️", "✉️", "✓", "📨", "✉️", "🧹", "📨"], className: "lane-left", size: "text-[24px]", opacity: "opacity-[0.35]" },
  { items: ["📬", "✉️", "✓", "📧", "📨", "✉️", "✓", "📮"], className: "lane-fast", size: "text-[18px]", opacity: "opacity-[0.28]" },
];

export default function EmojiBackground() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none">
      {/* soft colour washes keep the page readable while the lanes move behind it */}
      <div className="absolute inset-0 bg-gradient-to-b from-white/55 via-white/40 to-white/60" />
      <div className="absolute -left-24 top-24 size-72 rounded-full bg-emerald-200/25 blur-3xl" />
      <div className="absolute right-0 top-1/3 size-80 rounded-full bg-sky-200/25 blur-3xl" />

      <div className="absolute inset-x-0 top-24 space-y-24 sm:space-y-32">
        {Lanes.map((lane, laneIndex) => (
          <div key={laneIndex} className="relative flex w-full overflow-hidden">
            <div className={`lane ${lane.className} ${lane.opacity}`}>
              {[...lane.items, ...lane.items, ...lane.items, ...lane.items].map((glyph, index) => (
                <span
                  key={`${laneIndex}-${index}`}
                  className={`${lane.size} emoji-bob leading-none`}
                  style={{ animationDelay: `${(index % 8) * 0.55 + laneIndex * 0.4}s` }}
                >
                  {glyph}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* sorting tick marks that pulse in place, like addresses being verified */}
      <div className="absolute inset-x-0 bottom-24 flex justify-around opacity-[0.30]">
        {["✓", "📥", "✓", "🧾", "✓"].map((glyph, index) => (
          <span
            key={glyph + index}
            className="emoji-tick text-[18px] leading-none"
            style={{ animationDelay: `${index * 0.9}s` }}
          >
            {glyph}
          </span>
        ))}
      </div>
    </div>
  );
}

// Receipt to Budget — POST /api/analyze
// Body: { text } — pasted receipt / bank-alert text (20–6000 chars), OR
// { image } — a base64 data URL photo of a paper receipt (JPEG/PNG/WebP,
// resized client-side). Returns itemised, categorised spend with flags, a
// checks object and a one-line summary. Both paths share the same schema
// and server-side pipeline.
//
// AI Gateway: `new OpenAI()` with no arguments reads OPENAI_API_KEY +
// OPENAI_BASE_URL injected by Netlify AI Gateway at runtime. No key is
// hardcoded and the gateway is never called from browser code. The gateway
// activates after the site's first production deploy.
//
// The model extracts and categorises; all arithmetic (totals, category
// sums, percentages) is recomputed here so a model maths slip never
// reaches the page. Extra flags are added server-side for a stated-total
// mismatch, exact duplicate lines, and one item eating >50% of the spend.
// Repeated identical charges the model merged into one qty>1 item are
// expanded back into separate items (unless a stated total proves the
// amount was already the full line total), and a stated_total of 0 is
// treated as no stated total.
// Currency is detected from the pasted text itself (symbols and codes),
// defaulting to USD. For a photo there is no text to scan, so the model is
// asked to report the currency exactly as printed on the receipt and the
// same detector runs over that. A budget tip that cites no number is
// replaced with a computed line about the largest item — no generic advice.

import OpenAI from "openai";

const CATEGORIES = [
  "Food & Groceries",
  "Eating Out",
  "Transport",
  "Bills & Utilities",
  "Phone & Internet",
  "Shopping",
  "Health",
  "Entertainment",
  "Transfers",
  "Fees & Charges",
  "Other",
];

const json = (obj, status = 200) =>
  Response.json(obj, { status, headers: { "Cache-Control": "no-store" } });

const num = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};
const str = (v, max) =>
  (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, "").trim() : "").slice(0, max);
const money = (n, cur) => {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: cur }).format(n);
  } catch {
    return `${cur} ${Number(n).toFixed(2)}`;
  }
};

// Currency comes from the source, not the model's opinion: count the
// signals (symbols, ISO codes, "Rs"/"rupees") and take the most frequent.
// For pasted text the source is the text itself; for a photo it is the
// currency symbol/code the model reports as printed on the receipt.
// No signal at all means USD.
export function detectCurrency(text) {
  const signals = [
    ["INR", /₹|\bINR\b|\bRs\.?(?=[\s\d])|\brupees?\b/gi],
    ["NGN", /₦|\bNGN\b|\bnaira\b/gi],
    ["GBP", /£|\bGBP\b/gi],
    ["EUR", /€|\bEUR\b/gi],
    ["USD", /\$|\bUSD\b/gi],
  ];
  let best = null;
  let bestCount = 0;
  for (const [code, re] of signals) {
    const count = (text.match(re) || []).length;
    if (count > bestCount) {
      best = code;
      bestCount = count;
    }
  }
  return best || "USD";
}

function validate(data, currencySource) {
  if (!data || typeof data !== "object" || !Array.isArray(data.items)) return null;
  const rawItems = data.items
    .slice(0, 60)
    .map((it) => ({
      name: str(it?.name, 80),
      qty: Math.min(20, Math.max(1, Math.round(num(it?.qty) || 1))),
      amount: num(it?.amount),
      category: CATEGORIES.includes(it?.category) ? it.category : "Other",
    }))
    .filter((it) => it.name && it.amount !== null && it.amount !== 0);
  if (!rawItems.length) return null;

  // A stated total of 0 (or negative/missing) means the model found no
  // total in the text — treat it as absent, not as a real $0.00 total.
  const rawStated = num(data.stated_total);
  const statedTotal = rawStated !== null && rawStated > 0 ? rawStated : null;

  // The model sometimes merges repeated identical charges into one item
  // with qty > 1 and the amount counted once, which understates the total
  // and hides the duplicate. Expand qty back into separate items — unless
  // a stated total proves the amount was already the full line total (a
  // genuine "2 x Milk $8.58" line), where expanding would double-count.
  const sumAmounts = (list) =>
    Math.round(list.reduce((s, i) => s + i.amount, 0) * 100) / 100;
  const unexpandedTotal = sumAmounts(rawItems);
  const expandedTotal = sumAmounts(
    rawItems.map((i) => ({ amount: i.amount * i.qty }))
  );
  const expand =
    statedTotal === null ||
    Math.abs(expandedTotal - statedTotal) <= 0.01 ||
    Math.abs(unexpandedTotal - statedTotal) > 0.01;
  const items = (expand
    ? rawItems.flatMap((i) =>
        Array.from({ length: i.qty }, () => ({ ...i, qty: 1 }))
      )
    : rawItems.map((i) => ({ ...i, qty: 1 }))
  ).slice(0, 120);

  const currency = detectCurrency(currencySource);
  const total = Math.round(items.reduce((s, i) => s + i.amount, 0) * 100) / 100;
  const byCat = new Map();
  for (const i of items) byCat.set(i.category, (byCat.get(i.category) || 0) + i.amount);
  const categories = [...byCat.entries()]
    .map(([name, t]) => ({
      name,
      total: Math.round(t * 100) / 100,
      percent: total > 0 ? Math.round((t / total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.total - a.total);

  const flags = (Array.isArray(data.flags) ? data.flags : [])
    .slice(0, 5)
    .map((f) => ({
      title: str(f?.title, 70),
      detail: str(f?.detail, 220),
      severity: ["high", "medium", "low"].includes(f?.severity) ? f.severity : "low",
    }))
    .filter((f) => f.title && f.detail);

  // Server-side checks the model might miss.
  const totalMatches =
    statedTotal === null ? null : Math.abs(statedTotal - total) <= 0.01;
  if (totalMatches === false) {
    flags.unshift({
      title: "Total doesn't add up",
      detail: `The receipt says ${money(statedTotal, currency)}, but the items add up to ${money(total, currency)} — a difference of ${money(Math.abs(statedTotal - total), currency)}. Worth a second look.`,
      severity: "high",
    });
  }
  const seen = new Map();
  for (const i of items) {
    const key = `${i.name.toLowerCase()}|${i.amount}`;
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  const duplicates = [...seen.entries()].filter(([, count]) => count > 1);
  for (const [key, count] of duplicates) {
    const [name, amount] = key.split("|");
    flags.push({
      title: "Possible duplicate charge",
      detail: `"${name}" at ${money(Number(amount), currency)} appears ${count} times. If you only bought it once, you may have been charged twice.`,
      severity: "medium",
    });
  }
  const biggest = [...items].sort((a, b) => b.amount - a.amount)[0];
  const biggestPercent = total > 0 ? Math.round((biggest.amount / total) * 100) : 0;
  if (total > 0 && biggest.amount / total > 0.5 && items.length > 2) {
    flags.push({
      title: "One item dominates",
      detail: `"${biggest.name}" is ${biggestPercent}% of this spend. If that was planned, fine — if not, that's your budget leak.`,
      severity: "low",
    });
  }

  // The tip must cite this receipt — a specific item and a number.
  // A tip with no digit in it is generic advice; replace it with a
  // computed line about the largest item.
  let tip = str(data.budget_tip, 220);
  if (!/\d/.test(tip)) {
    tip = `Your biggest single line was ${biggest.name} at ${money(biggest.amount, currency)} — ${biggestPercent}% of this spend. Cutting just that one line next time saves you ${money(biggest.amount, currency)}.`;
  }

  return {
    merchant: str(data.merchant, 60) || "Your receipt",
    date_text: str(data.date_text, 40),
    currency,
    items,
    categories,
    total,
    stated_total: statedTotal,
    flags: flags.slice(0, 6),
    checks: {
      total_matches: totalMatches,
      duplicates_found: duplicates.length > 0,
      duplicate_count: duplicates.length,
      largest_item: {
        name: biggest.name,
        amount: biggest.amount,
        percent: biggestPercent,
      },
      item_count: items.length,
    },
    weekly_summary: str(data.weekly_summary, 220),
    budget_tip: tip,
  };
}

// Shared extraction instructions. `mode` is "text" (pasted receipt) or
// "image" (photo of a paper receipt); the JSON schema and rules are the
// same either way, only the source wording and currency ask differ.
function schemaInstructions(mode) {
  const source = mode === "image" ? "the photo" : "the text";
  const lines = [
    "Return ONLY valid JSON with exactly these keys:",
    '{ "merchant": "store or bank name if shown, else \\"\\"",',
    '  "date_text": "date as written, else \\"\\"",',
    '  "currency": "3-letter currency code, e.g. USD",',
  ];
  if (mode === "image") {
    lines.push(
      '  "currency_symbol": "the currency symbol exactly as printed on the receipt (e.g. \\"$\\", \\"₹\\", \\"₦\\", \\"£\\", \\"€\\"), else \\"\\" if no symbol is printed",'
    );
  }
  lines.push(
    '  "items": [{ "name": "plain-English item name", "qty": 1, "amount": 12.34, "category": "one of the list below" }],',
    `  "stated_total": number or null (null if no total is stated in ${source} — never 0),`,
    '  "flags": [{ "title": "short flag", "detail": "one plain sentence", "severity": "high|medium|low" }],',
    `  "weekly_summary": "ONE sentence, like a friend summarising this spend: what most of the money went on and the total. Plain English, no jargon. Do not call it a week unless ${source} itself spans several days.",`,
    '  "budget_tip": "ONE sentence that names a specific item from THIS receipt and its amount or share of the spend, e.g. \\"Cold Brew Coffee was 9.99 — 17% of this shop; making it at home twice a week saves about 20.\\". It must contain a number from the receipt. Generic advice with no item and no number is not acceptable." }',
    `Categories (use exactly these): ${CATEGORIES.join(", ")}.`,
    "Flags: only genuinely unusual things — a subscription renewal, a fee, a price that looks wrong, an item that dwarfs the rest, a charge with no clear purpose. If nothing is unusual, return an empty flags list. Do not flag normal groceries.",
    `NEVER merge identical or repeated lines. Every line in ${source} is a separate item, even if the name and amount repeat exactly — two identical charges must appear as two separate items, each with its full amount. Always set qty to 1: do not use qty to combine lines. If a single line itself shows a quantity (e.g. '2 x Milk $8.58'), return ONE item with qty 1 and amount 8.58, the line total.`,
    "Tax, fees, service charges, tips and discounts ARE items. Put tax, fees and service charges under 'Fees & Charges'; return discounts and credits as negative items. Only SUBTOTAL and TOTAL lines are not items. For example, if the receipt shows 'SUBTOTAL 52.21', 'TAX 1.72' and 'TOTAL 53.93', include {\"name\":\"TAX\",\"qty\":1,\"amount\":1.72,\"category\":\"Fees & Charges\"}, do not include the subtotal or total as items, and set stated_total to 53.93. The returned items, including tax and any negative discount, should add up to the stated total."
  );
  return lines;
}

async function analyze({ text, image }) {
  const client = new OpenAI(); // Netlify AI Gateway injects key + base URL
  const mode = image ? "image" : "text";
  const system =
    mode === "image"
      ? "You read photos of paper receipts and bills and turn them into a clear budget breakdown. Transcribe every priced line you can actually read — never invent items, prices or dates that are not visible in the photo. If the photo is not a receipt or bill, or no priced lines are readable, return the JSON with an empty items list. Amounts are positive numbers for money spent, except discounts and credits, which are negative items. You always reply with valid JSON and nothing else."
      : "You turn messy receipt and bank-alert text into a clear budget breakdown. Extract every charge you can find — never invent items, prices or dates that are not in the text. Amounts are positive numbers for money spent, except discounts and credits, which are negative items. You always reply with valid JSON and nothing else.";
  const userContent =
    mode === "image"
      ? [
          {
            type: "text",
            text: [
              "Read this photo of a receipt / bill and break down the spend shown in it.",
              "Report the currency exactly as printed on the receipt — the symbol if one is printed, and the 3-letter code. Do not convert amounts to another currency.",
              ...schemaInstructions("image"),
            ].join("\n"),
          },
          // Standard OpenAI vision content part. detail:"high" so small
          // receipt print stays legible to the model.
          { type: "image_url", image_url: { url: image, detail: "high" } },
        ]
      : [
          "Break down this receipt / bank-alert text:",
          "---",
          text,
          "---",
          ...schemaInstructions("text"),
        ].join("\n");
  const res = await client.chat.completions.create({
    model: "gpt-4o-mini",
    max_tokens: mode === "image" ? 1500 : 1000,
    temperature: 0.2,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: system },
      { role: "user", content: userContent },
    ],
  });
  const raw = res.choices?.[0]?.message?.content || "";
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) { try { parsed = JSON.parse(m[0]); } catch { /* fall through */ } }
  }
  // Currency source: the pasted text itself, or for a photo the symbol/code
  // the model reports as printed. The printed symbol is weighted heaviest —
  // it is what is actually on the paper.
  const currencySource =
    mode === "image"
      ? [parsed?.currency_symbol, parsed?.currency_symbol, parsed?.currency_symbol, parsed?.currency]
          .filter((v) => typeof v === "string")
          .join(" ")
      : text;
  return validate(parsed, currencySource);
}

// A photo arrives as a base64 data URL, already resized client-side.
// Accept JPEG/PNG/WebP only, and cap the payload well under function
// limits — anything bigger means the client resize did not happen.
const MAX_IMAGE_B64_CHARS = 6_000_000; // ≈4.5 MB decoded
function parseImage(value) {
  if (value === undefined || value === null || value === "") return { image: null };
  if (typeof value !== "string") {
    return { error: "That photo didn't come through properly. Please try snapping it again.", status: 400 };
  }
  const m = value.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) {
    return {
      error: "That photo format isn't supported here. Please use a JPG, PNG or WebP photo of the receipt.",
      status: 415,
    };
  }
  const b64 = m[2].replace(/\s/g, "");
  if (b64.length > MAX_IMAGE_B64_CHARS) {
    return {
      error: "That photo is still too large to send. Try a closer crop of just the receipt — or type or paste your list below.",
      status: 413,
    };
  }
  if (b64.length % 4 !== 0 || Buffer.from(b64, "base64").length === 0) {
    return { error: "That photo didn't come through properly. Please try snapping it again.", status: 400 };
  }
  const mime = m[1] === "jpg" ? "jpeg" : m[1];
  return { image: `data:image/${mime};base64,${b64}` };
}

export default async (req) => {
  try {
    if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
    let body;
    try { body = await req.json(); } catch { return json({ error: "Body must be valid JSON." }, 400); }
    const { image, error: imageError, status: imageStatus } = parseImage(body?.image);
    if (imageError) return json({ error: imageError }, imageStatus);
    const text = typeof body?.text === "string" ? body.text.trim().slice(0, 6000) : "";
    if (!image && !text) {
      return json({ error: "There's nothing to read yet — snap a receipt, type or paste your list, or tap a sample above." }, 400);
    }
    if (!image && text.length < 20) {
      return json({ error: "That's too short to read as a receipt. Type or paste a few lines with prices on them — or tap a sample above to see how it works." }, 400);
    }
    if (!image && !/\d/.test(text)) {
      return json({ error: "I can't see any prices in that text. Type or paste the list with the amounts included — the lines with numbers are the ones that matter." }, 422);
    }
    let result;
    try {
      result = await analyze({ text, image });
    } catch (e) {
      console.error("AI Gateway call failed:", e?.message || e);
      return json({
        error: "The reading service is not available right now. This usually means the site's first production deploy hasn't activated the AI Gateway yet — please try again in a few minutes.",
      }, 502);
    }
    if (!result) {
      return json({
        error: image
          ? "We couldn't read any priced items in that photo. Try again with the whole receipt flat, in good light, filling the frame — or type or paste your list below."
          : "We couldn't find any priced items in that text. Try typing or pasting the full list, prices and all.",
      }, 422);
    }
    return json(result);
  } catch (e) {
    console.error("analyze function error:", e?.message || e);
    return json({ error: "Something went wrong on our side. Please try again." }, 500);
  }
};

export const config = { path: "/api/analyze" };

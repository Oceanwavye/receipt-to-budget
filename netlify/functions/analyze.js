// Receipt to Budget — POST /api/analyze
// Body: { text } — pasted receipt / bank-alert text (20–6000 chars).
// Returns itemised, categorised spend with flags and a one-line weekly summary.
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
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};
const str = (v, max) =>
  (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, "").trim() : "").slice(0, max);

function validate(data) {
  if (!data || typeof data !== "object" || !Array.isArray(data.items)) return null;
  const items = data.items
    .slice(0, 60)
    .map((it) => ({
      name: str(it?.name, 80),
      qty: num(it?.qty) || 1,
      amount: num(it?.amount),
      category: CATEGORIES.includes(it?.category) ? it.category : "Other",
    }))
    .filter((it) => it.name && it.amount !== null && it.amount !== 0);
  if (!items.length) return null;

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

  const statedTotal = num(data.stated_total);
  const flags = (Array.isArray(data.flags) ? data.flags : [])
    .slice(0, 5)
    .map((f) => ({
      title: str(f?.title, 70),
      detail: str(f?.detail, 220),
      severity: ["high", "medium", "low"].includes(f?.severity) ? f.severity : "low",
    }))
    .filter((f) => f.title && f.detail);

  // Server-side checks the model might miss.
  if (statedTotal !== null && Math.abs(statedTotal - total) > 0.01) {
    flags.unshift({
      title: "Total doesn't add up",
      detail: `The receipt says ${statedTotal.toFixed(2)}, but the items add up to ${total.toFixed(2)} — a difference of ${Math.abs(statedTotal - total).toFixed(2)}. Worth a second look.`,
      severity: "high",
    });
  }
  const seen = new Map();
  for (const i of items) {
    const key = `${i.name.toLowerCase()}|${i.amount}`;
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  for (const [key, count] of seen) {
    if (count > 1) {
      const [name, amount] = key.split("|");
      flags.push({
        title: "Possible duplicate charge",
        detail: `"${name}" at ${Number(amount).toFixed(2)} appears ${count} times. If you only bought it once, you may have been charged twice.`,
        severity: "medium",
      });
    }
  }
  const biggest = [...items].sort((a, b) => b.amount - a.amount)[0];
  if (total > 0 && biggest.amount / total > 0.5 && items.length > 2) {
    flags.push({
      title: "One item dominates",
      detail: `"${biggest.name}" is ${Math.round((biggest.amount / total) * 100)}% of this spend. If that was planned, fine — if not, that's your budget leak.`,
      severity: "low",
    });
  }

  return {
    merchant: str(data.merchant, 60) || "Your receipt",
    date_text: str(data.date_text, 40),
    currency: /^[A-Z]{3}$/.test(data.currency || "") ? data.currency : "USD",
    items,
    categories,
    total,
    stated_total: statedTotal,
    flags: flags.slice(0, 6),
    weekly_summary: str(data.weekly_summary, 220),
    budget_tip: str(data.budget_tip, 220),
  };
}

async function analyze(text) {
  const client = new OpenAI(); // Netlify AI Gateway injects key + base URL
  const res = await client.chat.completions.create({
    model: "gpt-4o-mini",
    max_tokens: 1000,
    temperature: 0.2,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You turn messy receipt and bank-alert text into a clear budget breakdown. Extract every charge you can find — never invent items, prices or dates that are not in the text. Amounts are positive numbers for money spent. You always reply with valid JSON and nothing else.",
      },
      {
        role: "user",
        content: [
          "Break down this receipt / bank-alert text:",
          "---",
          text,
          "---",
          "Return ONLY valid JSON with exactly these keys:",
          '{ "merchant": "store or bank name if shown, else \\"\\"",',
          '  "date_text": "date as written, else \\"\\"",',
          '  "currency": "3-letter currency code, e.g. USD",',
          '  "items": [{ "name": "plain-English item name", "qty": 1, "amount": 12.34, "category": "one of the list below" }],',
          '  "stated_total": number or null,',
          '  "flags": [{ "title": "short flag", "detail": "one plain sentence", "severity": "high|medium|low" }],',
          '  "weekly_summary": "ONE sentence, like a friend summarising the week: what most of the money went on and the total. Plain English, no jargon.",',
          '  "budget_tip": "ONE practical sentence tied to THIS spend, not generic advice." }',
          `Categories (use exactly these): ${CATEGORIES.join(", ")}.`,
          "Flags: only genuinely unusual things — a subscription renewal, a fee, a price that looks wrong, an item that dwarfs the rest, a charge with no clear purpose. If nothing is unusual, return an empty flags list. Do not flag normal groceries.",
          "Tax, tips and fees shown on the receipt are items too (Fees & Charges for tax/fees). Discounts and savings lines are NOT items. If a line shows qty x unit price, amount is the line total.",
        ].join("\n"),
      },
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
  return validate(parsed);
}

export default async (req) => {
  try {
    if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
    let body;
    try { body = await req.json(); } catch { return json({ error: "Body must be valid JSON." }, 400); }
    const text = typeof body?.text === "string" ? body.text.trim().slice(0, 6000) : "";
    if (text.length < 20) {
      return json({ error: "Paste a bit more of the receipt — we need at least a few lines with prices to work with." }, 400);
    }
    let result;
    try {
      result = await analyze(text);
    } catch (e) {
      console.error("AI Gateway call failed:", e?.message || e);
      return json({
        error: "The reading service is not available right now. This usually means the site's first production deploy hasn't activated the AI Gateway yet — please try again in a few minutes.",
      }, 502);
    }
    if (!result) {
      return json({ error: "We couldn't find any priced items in that text. Try pasting the full receipt, prices and all." }, 422);
    }
    return json(result);
  } catch (e) {
    console.error("analyze function error:", e?.message || e);
    return json({ error: "Something went wrong on our side. Please try again." }, 500);
  }
};

export const config = { path: "/api/analyze" };

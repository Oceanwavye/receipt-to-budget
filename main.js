const SAMPLES = {
  grocery: `TRADER JOE'S #512
1420 Main Street, Austin, TX
12/08/2026  6:42 PM

Organic Whole Milk 1gal        $4.29
Free Range Eggs 12ct           $6.99
Sourdough Loaf                 $5.49
Chicken Breast 2.1 lb         $12.84
Hass Avocados 4ct              $5.00
Spaghetti 16oz                 $1.99
Marinara Sauce                 $3.49
Shredded Mozzarella            $4.79
Cold Brew Coffee               $9.99
Bananas 2.4 lb                 $2.13
TAX                            $1.86
TOTAL                         $58.86
VISA ****4471  APPROVED
Thank you for shopping with us!`,
  alerts: `CHASE ALERTS — checking ••4471
12/09  NETFLIX.COM              -$15.49
12/09  SHELL OIL 57442          -$48.20
12/10  CHIPOTLE 2214            -$13.75
12/10  AMAZON MKTPLACE*2K7      -$32.99
12/10  MONTHLY SERVICE FEE      -$12.00
12/11  VENMO PAYMENT            -$40.00
12/11  PLANET FITNESS           -$24.99
Available balance: $1,204.18`,
  weekend: `WEEKEND CARD ACTIVITY — Sat 12/06
UBER *TRIP                     $18.40
UBER *TRIP                     $18.40
AMC THEATRES #8841             $32.00
SWEETGREEN                     $16.25
TARGET 00012345                $54.63
STARBUCKS STORE 11209           $7.85
DOORDASH*THAI HOUSE            $29.14`,
};

const CAT_COLORS = {
  "Food & Groceries": "#0e7c4a",
  "Eating Out": "#ff7a1a",
  "Transport": "#2563eb",
  "Bills & Utilities": "#7c3aed",
  "Phone & Internet": "#0891b2",
  "Shopping": "#e84393",
  "Health": "#16a34a",
  "Entertainment": "#f59e0b",
  "Transfers": "#6366f1",
  "Fees & Charges": "#b91c1c",
  "Other": "#78716c",
};
const SEV_COLORS = { high: "#dc2626", medium: "#f59e0b", low: "#2563eb" };

const $ = (id) => document.getElementById(id);
const money = (n, cur) => {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).format(n);
  } catch {
    return `${cur || "USD"} ${Number(n).toFixed(2)}`;
  }
};
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let lastSummary = "";

function setCount() {
  const n = $("receipt").value.trim().length;
  $("count").textContent = n ? `${n.toLocaleString()} characters` : "";
}

document.querySelectorAll("[data-sample]").forEach((btn) => {
  btn.addEventListener("click", () => {
    $("receipt").value = SAMPLES[btn.dataset.sample];
    $("error").hidden = true;
    setCount();
    analyze();
  });
});
$("clear").addEventListener("click", () => {
  $("receipt").value = "";
  $("results").hidden = true;
  $("error").hidden = true;
  setCount();
  $("receipt").focus();
});
$("receipt").addEventListener("input", setCount);
$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(lastSummary);
    $("copy").textContent = "Copied ✓";
    setTimeout(() => ($("copy").textContent = "Copy summary"), 1600);
  } catch { /* clipboard unavailable */ }
});

function render(r) {
  const cur = r.currency;
  lastSummary = r.weekly_summary || "";
  $("summary").textContent = r.weekly_summary || "Here's your breakdown.";
  $("merchant").textContent = r.merchant || "Total spent";
  $("total").textContent = money(r.total, cur);
  const bits = [];
  if (r.date_text) bits.push(r.date_text);
  bits.push(`${r.items.length} item${r.items.length === 1 ? "" : "s"}`);
  bits.push(`${r.categories.length} categor${r.categories.length === 1 ? "y" : "ies"}`);
  $("meta").textContent = bits.join(" · ");

  $("bars").innerHTML = r.categories.map((c) => `
    <div class="bar-row">
      <div class="bar-head"><span>${esc(c.name)}</span><span>${money(c.total, cur)} · ${c.percent}%</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.max(c.percent, 2)}%;background:${CAT_COLORS[c.name] || "#78716c"}"></div></div>
    </div>`).join("");

  $("items").innerHTML = r.categories.map((c) => `
    <div class="group">
      <h3 style="color:${CAT_COLORS[c.name] || "#78716c"}">${esc(c.name)} — ${money(c.total, cur)}</h3>
      ${r.items.filter((i) => i.category === c.name).map((i) => `
        <div class="line"><span>${esc(i.name)}${i.qty && i.qty !== 1 ? ` <span class="qty">× ${i.qty}</span>` : ""}</span>
        <span class="amt">${money(i.amount, cur)}</span></div>`).join("")}
    </div>`).join("");

  const flags = r.flags || [];
  $("flags-card").hidden = !flags.length;
  $("flags").innerHTML = flags.map((f) => `
    <div class="flag"><span class="dot" style="background:${SEV_COLORS[f.severity] || "#2563eb"}"></span>
    <div><b>${esc(f.title)}</b><p>${esc(f.detail)}</p></div></div>`).join("");

  $("tip").hidden = !r.budget_tip;
  $("tip-text").textContent = r.budget_tip || "";

  $("results").hidden = false;
  $("results").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function analyze() {
  const text = $("receipt").value.trim();
  const err = $("error");
  err.hidden = true;
  if (text.length < 20) {
    err.textContent = "Paste a bit more of the receipt first — a few lines with prices — or tap a sample above.";
    err.hidden = false;
    return;
  }
  const btn = $("go");
  btn.disabled = true;
  btn.innerHTML = '<span class="spin">🧾</span> Reading your receipt…';
  try {
    const res = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
    render(data);
  } catch (e) {
    err.textContent = e.message;
    err.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "Break it down ✨";
  }
}

$("go").addEventListener("click", analyze);
setCount();

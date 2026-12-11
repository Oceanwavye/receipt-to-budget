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
const CUR_SYMBOLS = { USD: "$", INR: "₹", NGN: "₦", GBP: "£", EUR: "€" };
const LS_BUDGET = "rtb_budget";
const LS_HISTORY = "rtb_history";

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
const round2 = (n) => Math.round(n * 100) / 100;

// --- state -------------------------------------------------------------
let receipts = [];        // every analysis in the current combined view
let pendingAdd = false;   // next analysis appends instead of replacing
let pendingPhoto = null;  // { dataUrl, name, kb } — snapped, not yet read
let lastSummary = "";
let currentCurrency = "USD";

function loadBudget() {
  try {
    const v = Number(localStorage.getItem(LS_BUDGET));
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch { return 0; }
}
function loadHistory() {
  try {
    const h = JSON.parse(localStorage.getItem(LS_HISTORY) || "[]");
    return Array.isArray(h) ? h : [];
  } catch { return []; }
}
function saveHistory(entry) {
  try {
    const h = loadHistory();
    h.unshift(entry);
    localStorage.setItem(LS_HISTORY, JSON.stringify(h.slice(0, 20)));
  } catch { /* storage unavailable — history is a bonus, not a requirement */ }
}

// --- budget ------------------------------------------------------------
const budgetInput = $("budget");
const savedBudget = loadBudget();
if (savedBudget) budgetInput.value = savedBudget;
budgetInput.addEventListener("input", () => {
  try {
    const v = Number(budgetInput.value);
    if (Number.isFinite(v) && v > 0) localStorage.setItem(LS_BUDGET, String(v));
    else localStorage.removeItem(LS_BUDGET);
  } catch { /* ignore */ }
  if (receipts.length) render();
});
function budget() {
  const v = Number(budgetInput.value);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

// --- input -------------------------------------------------------------
function setCount() {
  const n = $("receipt").value.trim().length;
  $("count").textContent = n ? `${n.toLocaleString()} characters` : "";
}
function showError(msg) {
  const err = $("error");
  err.textContent = msg;
  err.hidden = false;
}
function goLabel() {
  if (pendingPhoto) return pendingAdd ? "Add this photo to my week" : "Read this photo";
  return pendingAdd ? "Add to my week" : "Break it down";
}
function clearPhoto() {
  pendingPhoto = null;
  $("photo").value = "";
  $("photo-preview-wrap").hidden = true;
  $("photo-preview").removeAttribute("src");
  $("photo-name").textContent = "";
  $("go").textContent = goLabel();
}

// --- photo receipts ------------------------------------------------------
// Snap (phone camera) or pick a file (desktop), shrink it in the browser,
// preview it, and only send it when the user taps the read button. Typing
// or pasting a list below stays a full, equal option.
const MAX_PHOTO_DIM = 1600;
const MAX_PHOTO_BYTES = 1_800_000;
const MAX_PHOTO_DATAURL = 5_500_000; // chars; server cap is 6,000,000

async function decodePhoto(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { /* fall through */ }
    try { return await createImageBitmap(file); } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function preparePhoto(file) {
  if (!file.type.startsWith("image/")) {
    throw new Error("That file isn't a photo we can read. Please choose a JPG or PNG photo of the receipt — or type or paste your list below.");
  }
  let source;
  try {
    source = await decodePhoto(file);
  } catch {
    throw new Error("We couldn't open that photo. Please use a JPG or PNG photo — or type or paste your list below.");
  }
  const srcW = source.width || source.naturalWidth;
  const srcH = source.height || source.naturalHeight;
  if (!srcW || !srcH) {
    throw new Error("We couldn't open that photo. Please try snapping it again — or type or paste your list below.");
  }
  // Shrink in steps until it is light enough for mobile data; a receipt
  // stays readable well below these sizes.
  let blob = null;
  for (const [maxDim, quality] of [[MAX_PHOTO_DIM, 0.8], [1280, 0.7], [1024, 0.6]]) {
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));
    canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
    blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= MAX_PHOTO_BYTES) break;
  }
  if (source.close) source.close();
  if (!blob) {
    throw new Error("We couldn't prepare that photo. Please try snapping it again — or type or paste your list below.");
  }
  if (blob.size > MAX_PHOTO_BYTES) {
    throw new Error("That photo is still too large to send, even after shrinking it. Try a closer crop of just the receipt — or type or paste your list below.");
  }
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  if (typeof dataUrl !== "string" || dataUrl.length > MAX_PHOTO_DATAURL) {
    throw new Error("That photo is still too large to send, even after shrinking it. Try a closer crop of just the receipt — or type or paste your list below.");
  }
  return { dataUrl, name: file.name || "Receipt photo", kb: Math.max(1, Math.round(blob.size / 1024)) };
}

$("snap").addEventListener("click", () => $("photo").click());
$("photo").addEventListener("change", async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  $("error").hidden = true;
  const snapBtn = $("snap");
  snapBtn.disabled = true;
  snapBtn.textContent = "Preparing photo…";
  try {
    pendingPhoto = await preparePhoto(file);
    $("photo-preview").src = pendingPhoto.dataUrl;
    $("photo-name").textContent = `${pendingPhoto.name} · ${pendingPhoto.kb} KB — ready to read`;
    $("photo-preview-wrap").hidden = false;
    $("go").textContent = goLabel();
    $("go").focus();
  } catch (e) {
    clearPhoto();
    showError(e.message);
  } finally {
    snapBtn.disabled = false;
    snapBtn.textContent = "Snap a receipt";
  }
});
$("photo-remove").addEventListener("click", () => {
  clearPhoto();
  $("error").hidden = true;
});

document.querySelectorAll("[data-sample]").forEach((btn) => {
  btn.addEventListener("click", () => {
    clearPhoto();
    $("receipt").value = SAMPLES[btn.dataset.sample];
    $("error").hidden = true;
    setCount();
    analyze();
  });
});
$("clear").addEventListener("click", () => {
  clearPhoto();
  $("receipt").value = "";
  $("error").hidden = true;
  setCount();
  $("receipt").focus();
});
$("receipt").addEventListener("input", setCount);
$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(lastSummary);
    $("copy").textContent = "Copied";
    setTimeout(() => ($("copy").textContent = "Copy summary"), 1600);
  } catch { /* clipboard unavailable */ }
});
$("add-another").addEventListener("click", () => {
  pendingAdd = true;
  clearPhoto();
  $("receipt").value = "";
  $("error").hidden = true;
  setCount();
  $("go").textContent = goLabel();
  document.querySelector(".input-card").scrollIntoView({ behavior: "smooth", block: "start" });
  $("receipt").focus();
});
$("start-again").addEventListener("click", () => {
  receipts = [];
  pendingAdd = false;
  clearPhoto();
  $("go").textContent = goLabel();
  $("receipt").value = "";
  $("results").hidden = true;
  $("error").hidden = true;
  setCount();
  document.querySelector(".input-card").scrollIntoView({ behavior: "smooth", block: "start" });
});
$("clear-history").addEventListener("click", () => {
  try { localStorage.removeItem(LS_HISTORY); } catch { /* ignore */ }
  renderHistory();
});

// --- combined view -----------------------------------------------------
function combinedView() {
  const cur = receipts[0].currency || "USD";
  const items = receipts.flatMap((r) => r.items);
  const total = round2(receipts.reduce((s, r) => s + r.total, 0));
  const byCat = new Map();
  for (const i of items) byCat.set(i.category, (byCat.get(i.category) || 0) + i.amount);
  const categories = [...byCat.entries()]
    .map(([name, t]) => ({
      name,
      total: round2(t),
      percent: total > 0 ? Math.round((t / total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.total - a.total);
  const flags = receipts.flatMap((r) => r.flags || []);
  if (new Set(receipts.map((r) => r.currency)).size > 1) {
    flags.unshift({
      title: "Mixed currencies",
      detail: "These receipts are in different currencies and have been added together without conversion, so treat the combined total with care.",
      severity: "medium",
    });
  }
  const seen = new Map();
  for (const i of items) {
    const key = `${i.name.toLowerCase()}|${i.amount}`;
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  const biggest = [...items].sort((a, b) => b.amount - a.amount)[0];
  return {
    cur,
    items,
    total,
    categories,
    flags,
    duplicates: [...seen.values()].some((c) => c > 1),
    anyMismatch: receipts.some((r) => r.checks && r.checks.total_matches === false),
    anyStated: receipts.some((r) => r.checks && r.checks.total_matches !== null && r.checks.total_matches !== undefined),
    biggest,
    biggestPercent: total > 0 && biggest ? Math.round((biggest.amount / total) * 100) : 0,
  };
}

function render() {
  if (!receipts.length) return;
  const v = combinedView();
  const cur = v.cur;
  currentCurrency = cur;
  $("budget-symbol").textContent = CUR_SYMBOLS[cur] || cur;
  const multi = receipts.length > 1;

  // Banner: only a combined view earns the word "week".
  $("banner-label").textContent = multi ? "Your week in one line" : "In one line";
  let summary;
  if (multi) {
    const top = v.categories[0];
    summary = `Across ${receipts.length} receipts totalling ${money(v.total, cur)}, most of the money went on ${top.name.toLowerCase()} — ${money(top.total, cur)}, ${top.percent}% of the lot.`;
  } else {
    summary = receipts[0].weekly_summary || "Here's your breakdown.";
  }
  lastSummary = summary;
  $("summary").textContent = summary;

  $("merchant").textContent = multi ? "Combined total" : receipts[0].merchant || "Total spent";
  $("total").textContent = money(v.total, cur);
  const bits = [];
  if (multi) {
    bits.push(`${receipts.length} receipts`);
    bits.push(receipts.map((r) => r.merchant).filter(Boolean).join(" + "));
  } else if (receipts[0].date_text) {
    bits.push(receipts[0].date_text);
  }
  bits.push(`${v.items.length} item${v.items.length === 1 ? "" : "s"}`);
  bits.push(`${v.categories.length} categor${v.categories.length === 1 ? "y" : "ies"}`);
  $("meta").textContent = bits.join(" · ");

  // Checks line — always visible, pass or fail.
  const checks = [];
  if (v.anyMismatch) checks.push("receipt total doesn't match its items");
  else if (v.anyStated) checks.push("total matches items");
  else checks.push("items added up in code");
  checks.push(v.duplicates ? "duplicate charge found" : "no duplicates found");
  if (v.biggest) checks.push(`largest item ${v.biggestPercent}% of spend`);
  $("checks").textContent = `Checked: ${checks.join(" · ")}`;
  $("checks").classList.toggle("warn", v.anyMismatch || v.duplicates);

  // Budget vs spend.
  const b = budget();
  $("budget-view").hidden = !b;
  if (b) {
    const pct = Math.round((v.total / b) * 100);
    const over = v.total > b;
    $("budget-text").textContent = `${money(v.total, cur)} of your ${money(b, cur)} monthly budget`;
    $("budget-pct").textContent = `${pct}% used`;
    const fill = $("budget-fill");
    fill.style.width = `${Math.min(pct, 100)}%`;
    fill.classList.toggle("over", over);
    $("budget-note").textContent = over
      ? `Over budget by ${money(v.total - b, cur)}.`
      : `${money(b - v.total, cur)} of the budget left.`;
    $("budget-note").classList.toggle("over", over);
  }

  $("bars").innerHTML = v.categories.map((c) => `
    <div class="bar-row">
      <div class="bar-head"><span>${esc(c.name)}</span><span>${money(c.total, cur)} · ${c.percent}%${b ? ` · ${Math.round((c.total / b) * 100)}% of budget` : ""}</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.max(c.percent, 2)}%;background:${CAT_COLORS[c.name] || "#78716c"}"></div></div>
    </div>`).join("");

  $("items").innerHTML = v.categories.map((c) => `
    <div class="group">
      <h3 style="color:${CAT_COLORS[c.name] || "#78716c"}">${esc(c.name)} — ${money(c.total, cur)}</h3>
      ${v.items.filter((i) => i.category === c.name).map((i) => `
        <div class="line"><span>${esc(i.name)}${i.qty && i.qty !== 1 ? ` <span class="qty">× ${i.qty}</span>` : ""}</span>
        <span class="amt">${money(i.amount, cur)}</span></div>`).join("")}
    </div>`).join("");

  $("flags-card").hidden = !v.flags.length;
  $("flags").innerHTML = v.flags.map((f) => `
    <div class="flag"><span class="dot" style="background:${SEV_COLORS[f.severity] || "#2563eb"}"></span>
    <div><b>${esc(f.title)}</b><p>${esc(f.detail)}</p></div></div>`).join("");

  const tip = multi && v.biggest
    ? `Your biggest single line across these receipts was ${v.biggest.name} at ${money(v.biggest.amount, cur)} — ${v.biggestPercent}% of the combined spend.`
    : receipts[receipts.length - 1].budget_tip;
  $("tip").hidden = !tip;
  $("tip-text").textContent = tip || "";

  $("results").hidden = false;
}

// --- history -----------------------------------------------------------
function renderHistory() {
  const h = loadHistory();
  $("history-card").hidden = !h.length;
  if (!h.length) return;

  const compare = $("compare");
  compare.hidden = true;
  if (h.length >= 2) {
    const [now, prev] = h;
    const topName = Object.entries(now.categories || {}).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (topName && now.currency === prev.currency) {
      const nowAmt = now.categories[topName];
      const prevAmt = (prev.categories || {})[topName];
      if (prevAmt) {
        const diff = Math.round(((nowAmt - prevAmt) / prevAmt) * 100);
        compare.textContent = diff === 0
          ? `${topName} is level with your last breakdown (${money(nowAmt, now.currency)} both times).`
          : `${topName} is ${diff > 0 ? "up" : "down"} ${Math.abs(diff)}% vs your last breakdown (${money(nowAmt, now.currency)} vs ${money(prevAmt, prev.currency)}).`;
        compare.hidden = false;
      } else {
        compare.textContent = `${topName} is new at the top this time (${money(nowAmt, now.currency)}) — it didn't appear in your last breakdown.`;
        compare.hidden = false;
      }
    }
  }

  $("history").innerHTML = h.slice(0, 5).map((e) => `
    <div class="history-row">
      <span>${esc(new Date(e.ts).toLocaleDateString("en-GB", { day: "numeric", month: "short" }))} · ${esc(e.merchant || "Receipt")}</span>
      <span class="amt">${money(e.total, e.currency)}</span>
    </div>`).join("");
}

// --- analyse -----------------------------------------------------------
async function analyze() {
  const photo = pendingPhoto;
  const text = $("receipt").value.trim();
  $("error").hidden = true;
  if (!photo && !text) {
    showError("There's nothing to read yet — snap a receipt, type or paste your list, or tap a sample above.");
    return;
  }
  if (!photo && text.length < 20) {
    showError("That's too short to read as a receipt. Type or paste a few lines with prices on them — or tap a sample above to see how it works.");
    return;
  }
  if (!photo && !/\d/.test(text)) {
    showError("I can't see any prices in that text. Type or paste the list with the amounts included — the lines with numbers are the ones that matter.");
    return;
  }
  const btn = $("go");
  btn.disabled = true;
  btn.innerHTML = '<span class="spin" aria-hidden="true"></span> Reading your receipt…';
  try {
    const res = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(photo ? { image: photo.dataUrl } : { text }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
    if (pendingAdd && receipts.length) receipts.push(data);
    else receipts = [data];
    pendingAdd = false;
    if (photo) clearPhoto(); // consumed — results below are the record
    btn.textContent = goLabel();
    saveHistory({
      ts: Date.now(),
      merchant: data.merchant,
      total: data.total,
      currency: data.currency,
      categories: Object.fromEntries((data.categories || []).map((c) => [c.name, c.total])),
    });
    render();
    renderHistory();
    $("results").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (e) {
    showError(e.message);
  } finally {
    btn.disabled = false;
    if (btn.textContent.includes("Reading")) btn.textContent = goLabel();
  }
}

$("go").addEventListener("click", analyze);
setCount();
renderHistory();

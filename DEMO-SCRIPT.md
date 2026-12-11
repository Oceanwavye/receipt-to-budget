# Receipt to Budget — demo video script (≤3 min, target ~2 min)

Updated 11 Dec 2026 for the current product (budget tracking, week
aggregation, checks line, duplicate-charge flag, history). Narration is
plain English, no hype. Record the live site, or use the produced cut at
`~/workspace/edvinci-2026/receipt-to-budget-demo-v2.mp4` (~2:01).

## 0:00 — The problem (homepage headline)
> "Every week, money leaks out through receipts and bank alerts nobody
> reads. Receipt to Budget turns that mess into a budget you can actually
> see. Paste a receipt — messy is fine — and the AI does the reading."
- Caption: "Receipts and bank alerts, turned into a budget"

## — Set a budget, run the Grocery sample
> "First, set a monthly budget — say, two hundred dollars. One tap loads
> a grocery receipt. The AI itemises every line, sorts it into
> categories, and checks its own work: the total matches the receipt,
> and there are no duplicate charges. Fifty-eight dollars eighty-six.
> That's twenty-nine percent of the budget, with a hundred and
> forty-one dollars left. Even the tip cites your receipt — the cold
> brew was seventeen percent of the shop."
- Point at: budget input, "In one line" banner, checks line,
  spend-vs-budget bar, category bars.
- Caption: "AI itemises, categorises, and checks the total"

## — Add another receipt (Bank alerts) → combined week
> "Add another receipt — this time, a run of bank alerts. Now it's a
> real week: two receipts, two hundred and forty-six dollars combined,
> summed up in one line. Subscriptions like Netflix and the gym sit in
> plain sight, the AI flags the twelve-dollar monthly service fee —
> money leaving for nothing — and the budget bar tells the truth:
> twenty-three percent over."
- Point at: "Your week in one line", combined total, "Worth a second
  look" flags, over-budget bar.
- Caption: "Add receipts to build your week — flags included"

## — Weekend sample: duplicate charge caught
> "And this one hides a trap — a weekend of card activity where the
> same Uber trip, eighteen dollars forty, was charged twice. The app
> catches the duplicate automatically and flags it for a second look.
> That's a refund waiting to happen."
- Point at: $176.67 total, checks line ("duplicate charge found"), the
  two $18.40 Uber lines, "Possible duplicate charge" flag.
- Caption: "Duplicate charge caught automatically"

## — Currency (paste a rupee receipt)
> "It reads the currency from the text, too — rupees here, and it works
> the same for naira, pounds or euros. The budget follows the currency."
- Point at: ₹ total and ₹ budget bar.
- Caption: "Currency detected from the text — ₹, ₦, £, €, $"

## — History and privacy
> "Every breakdown is saved in your browser, so you can see whether a
> category is creeping up compared with last time. No account, and your
> receipt text is never stored on a server."
- Point at: "Your past breakdowns" card and the privacy line.
- Caption: "History stays in your browser. No account."

## — Close (back to the headline)
> "Paste any receipt of your own — a grocery shop, bank alerts, a messy
> week of card activity. Receipt to Budget: paste a receipt, see where
> your money went."
- End on the homepage headline.
- Caption: "Receipt to Budget — paste a receipt, see where your money went"

## Weekend duplicate-charge bug — fixed
The Weekend sample's duplicate Uber charge was previously merged by the
model into one line, so the duplicate flag did not fire. That bug is
fixed and verified live (11 Dec 2026): the Weekend sample returns a
$176.67 total with a "Possible duplicate charge" flag for the two
$18.40 Uber lines, no bogus mismatch flag, and the checks line reads
"Checked: items added up in code · duplicate charge found · largest
item 31% of spend". The duplicate-charge segment is back in the demo
(v2 cut).

## Recording checklist
- [ ] Live site open, samples tested once before recording
- [ ] Notifications off, battery charged
- [ ] Speak slowly; total under 3:00
- [ ] Upload public, paste link into the Edvinci submission

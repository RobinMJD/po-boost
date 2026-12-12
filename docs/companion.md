# Companion service protocol (phase 0: files)

PO Boost can work with a **companion service**: a service an organization runs to follow the work its purchase orders pay for (people's days, months, deliverables), such as a consumption or timesheet tracker. The companion never calls Talentia. PO Boost stays the only bridge, and only when the user acts. This page specifies what PO Boost 1.69 implements: **files only**. Sign-in and an HTTPS API come in later versions and use the same documents.

Principles:

- **Settings, not code.** The companion is named in the organization settings (format 2). Nothing a companion sends is code: every document is data, checked strictly.
- **Days only.** Amounts in euros never leave the browser. PO Boost converts Talentia's amounts to days (or months) with each line's unit price; the companion sends and receives days, months or deliverables.
- **The user confirms every Talentia write.** A receipt plan only *fills in* quantities in PO Boost's existing receipt screens; the user checks them and confirms, and the receipt is entered exactly as any other.
- **No names in snapshots.** Logins identify people; names never leave the browser.
- **No access to the companion's site in phase 0.** PO Boost asks for no permission for it and never contacts it.

## Organization settings, format 2

A settings file of `"version": 2` may hold a `revision` (an integer the organization raises with each change) and a `companion` block. Format 1 stays valid and means no companion.

```json
{
  "format": "po-boost-organization",
  "version": 2,
  "revision": 7,
  "talentia": { "url": "https://yourcompany.finance.talentiacloud.com", "signInName": "yourcompany" },
  "companion": {
    "protocol": 1,
    "name": "Example tracker",
    "url": "https://tracker.example.com",
    "apiBase": "/api/po-boost/v1",
    "auth": {
      "type": "entra",
      "tenant": "00000000-0000-0000-0000-000000000000",
      "clientId": "00000000-0000-0000-0000-000000000000",
      "scope": "api://00000000-0000-0000-0000-000000000000/example-tracker/PoBoost.Sync"
    },
    "features": { "fileExchange": true, "snapshotPush": false, "receiptAcks": false, "receiptPlan": false, "peopleNames": false, "invoicesInSnapshot": false },
    "scope": { "companies": ["100001"], "suppliers": ["F000001", "F000002"] }
  }
}
```

| Field | Rule |
|---|---|
| `protocol` | The protocol version: `1`. Another value is refused (update PO Boost). |
| `name` | Shown in PO Boost, 1–80 characters. |
| `url` | As Talentia's and VDoc's addresses: `https`, one plain host, no credentials; only its origin is kept. |
| `apiBase` | A path on that site, starting with `/`: plain segments, never `.` or `..`, no query, fragment, `%` or backslash. Kept for later versions. |
| `auth` | Optional. `type` `entra`, `tenant` and `clientId` as GUIDs, a `scope`. Stored and shown only: phase 0 signs in to nothing. |
| `features` | Booleans, each off unless set: `fileExchange` (the files below), `snapshotPush`, `receiptAcks`, `receiptPlan` (later versions), `peopleNames` (names in the plan shown), `invoicesInSnapshot`. Unknown names are ignored. |
| `scope` | `companies` (Talentia company codes, 50 at most) and `suppliers` (Talentia supplier codes, 5,000 at most): codes of letters, digits, `-` and `_`. Only POs whose company **and** supplier are listed are shared; an empty list shares nothing, never everything. Since PO Boost 1.71 one snapshot holds every company PO Boost lists (Settings & help, General, *Companies*); a company of the scope PO Boost does not list is named beside **Export for companion**. |

A format 2 file may also give the organization's defaults for three receipt settings, which the plan's end and the snapshot's `monthLocked` use too:

```json
"receipts": { "fiscalYearStart": 1, "yearEndDay": 16, "validationDay": 1 }
```

Each is optional and an integer: `fiscalYearStart` 1–12 (the fiscal year's first month), `yearEndDay` 0–28 (the fiscal year's last month's due day; 0: its last day, as any month), `validationDay` 1–28 (finance's validation day, in the next month). Other names are ignored. They apply until a user chooses their own in *Settings & help → Receipts*; a user's choice always wins. Keep `yearEndDay` equal to the companion's year-end closing day.

*Settings & help → Organization* shows the companion (name, address, API path, sign-in, features, scope), and the settings file it exports keeps the block as read.

## Receipt plan (companion → PO Boost)

*Purchase orders → Active → Import receipt plan* reads a JSON file of at most 2 MB and 5,000 items. Unknown fields are ignored; anything else not as below refuses the whole file, saying where.

```json
{
  "schema": "companion.receipt-plan", "version": 1,
  "month": "2026-12", "generatedAt": "2026-12-14T07:30:00Z", "closesOn": "2026-12-16",
  "items": [
    { "ref": "rp_000001", "revision": 2, "status": "approved", "company": "100001", "poNumber": "97001", "lineId": "90000501",
      "unit": "day", "quantity": 19.75, "lineReceivedAtPlan": 17,
      "components": { "approvedThisMonth": 17.75, "carriedOver": 2, "advanceUsed": 0 }, "people": [{ "ref": "p_0001" }] },
    { "ref": "rp_000003", "revision": 1, "status": "confirmed", "company": "100001", "poNumber": "97003", "lineId": "90000503", "unit": "day", "quantity": 18 },
    { "ref": "rp_000004", "revision": 1, "status": "needs_attention", "reason": "line_unlinked", "company": "100001", "poNumber": "97004",
      "lineId": null, "unit": "deliverable", "quantity": null }
  ]
}
```

A complete example: [`companion-receipt-plan.sample.json`](companion-receipt-plan.sample.json).

| Field | Rule |
|---|---|
| `month` | `yyyy-MM`. A plan is taken only during its own month, until `closesOn` (or, without it, the month's due day as *Settings & help → Receipts* says it, the organization's `receipts` defaults included: its last day, the fiscal year's last month's earlier day). Another month's plan is refused. |
| `closesOn` | Optional, `yyyy-MM-dd`, not before the month. Receipts filled in from the plan are dated within the month, never after it. |
| `ref`, `revision` | The item's stable id (letters, digits, `_ . : -`, 64 at most) and its revision. Two items never share a `ref`. |
| `status` | `approved`: filled in once every check passes. `confirmed`: shown as *waiting for approval*, never filled in. `needs_attention` with `reason` (`line_unlinked`, `work_without_line`, `line_overrun`, `split_unknown`, `amendment_pending`, `transfer_to_confirm`; another code is shown as is): shown, never filled in. |
| `company`, `poNumber`, `lineId` | Talentia's codes. `lineId` is `null` only on an item needing attention. Two approved items never name the same line. |
| `unit`, `quantity` | `day`: 0 to 500 in quarter days, only on a day line (unit `J`, or no unit and a unit price from 150 to 2,500). `month`: 0 to 500 in whole or half months, only on a month line (`M`). `deliverable` with `1`: only on a lump-sum line (no unit, a quantity of 1). `deliverable` with `null`: the line's remainder, worked out by PO Boost, on a line received by amount (no quantity) or a lump-sum line. |
| `lineReceivedAtPlan` | What the line had received when the plan was made, in the item's unit, computed from received amounts (`receivedFromAmount` below), up to 4 decimals. Required on `day` and `month` items to fill them in. |
| `poLabel`, `lineLabel`, `components`, `people`, `approvedAt`, `waitingFor` | Shown only. A person's `name` is shown only when `features.peopleNames` is on. |

PO Boost keeps the last plan imported in the browser's storage (days, months and deliverables: a plan holds no amount) and deletes it once its month's receipts are due. *Remove* deletes it at once.

**Where it shows.** On Active, a banner says the plan's month, its counts, the last day its receipts may be dated, and the items whose PO the user's Talentia lists do not show (*Not found in your Talentia lists*); each PO named gets chips (*6 days approved (Example tracker)*, *4 days waiting for approval*, *Needs attention: …*); a PO's page lists its items. **Receive approved** opens the month-end screen with the POs that have approved items.

**Filling in.** When a receipt screen opens (one PO, or the month-end screen), PO Boost reads the PO's lines in Talentia, then checks each approved item, in this order; any failure shows as *check failed* with its reason and fills nothing:

1. the plan's month is open today (today in the month, not after its end);
2. the line exists on the PO;
3. the unit matches the line (table above);
4. **stale-plan guard**: the line's `receivedFromAmount` read now equals `lineReceivedAtPlan` (within 0.001): any difference means something was received or cancelled since the plan was made, and the user is asked to refresh the plan;
5. the quantity is not more than what is left on the line (its quantity less `receivedFromAmount`; on a line received by amount, its amount less what it received).

The quantity is then typed into the line, **by quantity** on day, month and lump-sum lines (by amount only on a line received by amount), as the user would. Nothing else changes: the user can change it, PO Boost's own checks still apply, the receipt date must stay within the plan's month, and the user confirms; the receipt is entered, checked by Talentia and read back exactly as any other, once.

## Snapshot (PO Boost → companion)

*Reports → Export for companion* (with `fileExchange` on) reads, one PO at a time, the lines (Talentia's view) and the history (*Révision*) of every PO of the scope in the Talentia lists PO Boost holds for the company it is connected to, then saves a JSON file named `PO Boost - Companion snapshot_yyyy-MM-dd_HH-mm-ss.json`. It waits while Talentia's lists are being read or something is being written, and can be stopped. The user gives the file to the companion: PO Boost sends nothing.

Envelope: `{ "schema": "companion.snapshot", "version": 1, "exportSchema": "1.2", "extractedAt", "talentiaUser", "scope", "pos", "lines", "receipts", "receiptLines" [, "invoices"] }`, at most 2 MB and 5,000 items. Each document holds only these fields:

| Document | Fields |
|---|---|
| `pos` | `poNumber`, `company`, `id`, `label`, `poDate`, `supplierCode`, `supplierName`, `costCentre`, `nature`, `status`, `blocked`, `closed`, `closingDate`, `requesterLogin`, `creatorLogin`, `creationDate`, `latestReceiptDate`, `latestReceiptBy`, `lineCount`, `dayBasis`, `daysOrdered`, `daysReceived`, `ownerLogin`, `ownerSetBy`, `ownerSetOn`, `ownerVerified`, `links`, `linksSetBy`, `linksSetOn` |
| `lines` | `poNumber`, `company`, `lineId`, `article`, `label`, `unit`, `basis`, `isDays`, `quantity`, `quantityReceived`, `quantityLeft`, `receivedFromAmount`, `realisationDate` |
| `receipts` | `poNumber`, `company`, `receiptNo`, `date`, `month`, `monthLocked`, `days`, `daysStatus`, `author` |
| `receiptLines` | `company`, `poNumber`, `receiptNo`, `date`, `lineId`, `days`, `confidence` |
| `invoices` (only with `invoicesInSnapshot`) | `poNumber`, `company`, `invoiceNo`, `date`, `month`, `days`, `daysStatus` |

No amount in euros and no person's name: `supplierName` is a company's, people are logins.

- **Line basis** (`basis`): `day` (unit `J`), `month` (`M`), `unit_<code>` (another unit), and without a unit `amount_only` (quantity 0), `lump_sum` (quantity 1), `day_inferred` (unit price from 150 to 2,500) or `other`. `isDays`: `day` or `day_inferred`.
- **`receivedFromAmount`**: the line's received amount ÷ its unit price, 4 decimals, in its own unit; `null` without a quantity or a price. Talentia's own `quantityReceived` can be wrong on lines received by amount, so days come from amounts. `quantityLeft` is Talentia's quantity less its quantity received.
- **Days of a receipt or an invoice**: its amount ÷ the unit price of the PO's day lines when they share one price (`daysStatus` `ok`), or when only one of them received anything (`ok_single_received_price`); otherwise `null` with `no_day_lines`, `ambiguous_mixed_day_and_non_day_lines` (a line not in days received something) or `ambiguous_several_unit_prices`. `daysReceived` adds the receipts' days when all are known.
- **`dayBasis`**: `day` (day lines only), `mixed`, `none`. `daysOrdered`: the day lines' quantities.
- **`monthLocked`**: the month is past finance's validation day of the next month (*Settings & help → Receipts*), or, for the fiscal year's last month, past its due day. `author`: the latest receipt's author (Talentia's list names only that one), on the receipt of that day when it is alone on it.
- **`receiptLines`**: each receipt split by day line, never guessed. `exact`: the PO has one day line, or only one of its day lines received anything (and no other line received anything): each receipt is that line's. `inferred`: exactly one split in quarter days fits every receipt's amount and each line's total received, the receipts adding up to what the PO says received (a bounded search; past its limit, nothing). Otherwise the receipt is left out.
- **Owner tag**: the owner text PO Boost signs in Talentia (see the user guide). `ownerVerified` is `true` when its signature matches, `false` when an owner text failed verification, `null` when none is known; an owner kept in the browser only is not sent. It says that PO Boost wrote the text, not who the person is.
- **Invoices**: an invoice listed under several receipts counts once, its amounts added.
- **Linked POs** (export 1.2, PO Boost 1.70; 1.2 is 1.1 with these three fields): `links` is a list of `{ "po", "company", "relation", "verified", "pending" }`, those five fields only: the linked PO's number and company (any company, even outside the scope: number and company only), `relation` `previous` or `next` from this PO's point of view, `verified` `true` when PO Boost's signature on this PO's links text matched, `false` when that text failed verification, `null` when the link is only known in this browser, and `pending` `true` while it waits in this browser to be written in Talentia. `linksSetBy` is the login who last set this PO's links text (never a name) and `linksSetOn` its day (`yyyy-MM-dd`), `null` without one. The text's format: [linked-pos.md](linked-pos.md).

## Later phases

Signing in (Microsoft Entra ID with PKCE), sending snapshots and receipt acknowledgments over HTTPS to `url` + `apiBase`, and reading the plan live are not part of PO Boost 1.69. They will reuse these documents unchanged, ask for access to the companion's site only then, and need the user's approval for any change to `url`, `auth` or `scope`.

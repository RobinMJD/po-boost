# Companion service protocol (files; services, 1.74; connected services, `companion/1`, 1.75; a PO's figures and scoped sends, 1.82)

PO Boost can work with a **companion service**: a service an organization runs to follow the work its purchase orders pay for (people's days, months, deliverables), such as a consumption or timesheet tracker. The companion never calls Talentia. PO Boost stays the only bridge, and only when the user acts. This page specifies what PO Boost implements: **files** (1.69), the organization's **services** (`services[]`, 1.74) and the **review** of a receipt plan before its receipts are entered (1.74), and, since 1.75, services **connected through their own site** with the user's session there ([`companion/1`](#connected-services-companion1-po-boost-175)), which exchange the same documents.

Principles:

- **Settings, not code.** The companion is named in the organization settings (format 2). Nothing a companion sends is code: every document is data, checked strictly.
- **Days only.** Amounts in euros never leave the browser. PO Boost converts Talentia's amounts to days (or months) with each line's unit price; the companion sends and receives days, months or deliverables.
- **The user confirms every Talentia write.** A receipt plan opens a review (1.74): the user ticks, may lower, and confirms; each receipt is entered exactly as any other.
- **No names in snapshots.** Logins identify people; names never leave the browser.
- **Only the sites the user allowed.** PO Boost works on a service's site only once the user allowed it there (an optional host permission, asked when they click **Allow PO Boost on …**), and only for a service the organization's settings name. It uses the user's own session on that site: no app, no token, no sign-in of its own.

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
    "features": { "fileExchange": true, "snapshotPush": false, "receiptAcks": false, "receiptPlan": false, "peopleNames": false, "invoicesInSnapshot": false },
    "scope": { "companies": ["999001"], "suppliers": ["F000001", "F000002"] }
  }
}
```

| Field | Rule |
|---|---|
| `protocol` | The protocol version: `1`. Another value is refused (update PO Boost). |
| `name` | Shown in PO Boost, 1–80 characters. |
| `url` | As Talentia's and VDoc's addresses: `https`, one plain host, no credentials; only its origin is kept. |
| `apiBase` | A path on that site, starting with `/`: plain segments, never `.` or `..`, no query, fragment, `%` or backslash. Kept for later versions. |
| `auth` | Ignored since PO Boost 1.81, as any unknown field: PO Boost signs in to nothing (it uses the service's own session). Earlier versions stored and showed it. |
| `features` | Booleans, each off unless set: `fileExchange` (the files below), `snapshotPush`, `receiptAcks`, `receiptPlan` (later versions), `peopleNames` (names in the plan shown), `invoicesInSnapshot`. Unknown names are ignored. |
| `scope` | `companies` (Talentia company codes, 50 at most) and `suppliers` (Talentia supplier codes, 5,000 at most): codes of letters, digits, `-` and `_`. Only POs whose supplier is listed are shared: no supplier listed shares **nothing** (data minimization). Their company must be listed too, except that no company listed means **all the companies the user lists in PO Boost** (no restriction; PO Boost 1.74.1, before which it shared nothing). Since PO Boost 1.71 one snapshot holds every company PO Boost lists (Settings & help, Organization, *Companies*); a company of the scope PO Boost does not list is named beside **Export for companion**. |

A format 2 file may also give the organization's defaults for three receipt settings, which the plan's end and the snapshot's `monthLocked` use too:

```json
"receipts": { "fiscalYearStart": 1, "yearEndDay": 16, "validationDay": 1 }
```

Each is optional and an integer: `fiscalYearStart` 1–12 (the fiscal year's first month), `yearEndDay` 0–28 (the fiscal year's last month's due day; 0: its last day, as any month), `validationDay` 1–28 (finance's validation day, in the next month). Other names are ignored. They apply until a user chooses their own in *Settings & help → Receipts*; a user's choice always wins. `askReason` (1.76, `true` or `false`, `false` unless said): whether a quantity lowered in a receipt plan's review asks why; without it, lowering is routine and its acknowledgment says `partial`. Keep `yearEndDay` equal to the companion's year-end closing day.

*Settings & help → Organization* shows the companion (name, address, API path, sign-in, features, scope), and the settings file it exports keeps the block as read.

## Services (format 2, PO Boost 1.74)

A format 2 file may list the services the organization works with in `services` (10 at most). A service may do only what its settings allow: each feature is `allow` or `deny`, and `deny` unless said. A service never switches on more than its settings allow.

```json
"services": [
  {
    "id": "example-tracker",
    "name": { "en": "Example consumption tracker", "fr": "Suivi des consommations (exemple)" },
    "origin": "https://tracker.example.com",
    "manifest": "/po-boost/manifest.json",
    "channel": "companion/1",
    "auth": "session",
    "features": { "receivePlan": "allow", "sendSnapshot": "allow", "sendReceipts": "allow", "settingsRefresh": "deny", "pageHandoff": "deny", "peopleNames": "allow" },
    "scope": { "companies": ["999001"], "suppliers": ["F000001", "F000002"] }
  }
]
```

| Field | Rule |
|---|---|
| `id` | 3–40 characters of `a-z`, `0-9` and `-`, unique (`companion` is taken by a `companion` block). |
| `name` | `{ "en", "fr" }`, 60 characters each at most (one of them is enough: the other takes it), or one text for both. |
| `origin` | `https`, one plain host, no credentials, no path, query or fragment (refused rather than dropped); never Talentia's or VDoc's address, nor a host of their clouds. |
| `manifest` | A path on that same site, as `apiBase` above: the service's description PO Boost reads through its tab (1.75, [below](#the-manifest)). |
| `channel` | `companion/1`. Another channel is kept and shown, and the service is said unusable by this version. |
| `auth` | `session`: the service's own signed-in session in its tab (no token in PO Boost). Anything else is kept and shown, and the service is said unusable. |
| `features` | `receivePlan` (its receipt plan: a file, or read through its tab), `sendSnapshot` (*File for {name}*: a file, or sent through its tab, checked first), `sendReceipts` (the review's results, sent through its tab), `settingsRefresh` (new settings read through its tab, reviewed), `pageHandoff` (its page's **Send to PO Boost** buttons), `peopleNames` (people's names in its plan shown), `hierarchy` (1.89: its [budget lines and projects](#hierarchy), read on *Finance → Budgets*). Each `allow` or `deny`; unknown names are ignored. The features are a ceiling: the service's manifest can offer less, never more. |
| `scope` | As the companion's: `companies` (none listed: all the user's companies) and `suppliers` (none listed: nothing shared). Shown as *All your companies* / *N companies*, and *No supplier: nothing shared* / *N suppliers*, their codes on hover. |

A `companion` block (1.69) is still read and shown as a service of id `companion`, exchanging files only: `fileExchange` allows `receivePlan` and `sendSnapshot`, `peopleNames` allows `peopleNames`. When both exist, the receipt plan and the snapshot go with the first service of `services` that allows them, then the companion.

**One service, once (1.74.1).** When an entry of `services` has the companion's address (`origin` equal to the companion's `url`), the companion block is that service's **legacy alias**: PO Boost shows and uses one service. The entry of `services` wins for its name, features, scope, channel and sign-in; the companion only fills a feature the service does not name (its `fileExchange`: receipt plans and snapshots as files allowed) and says whether invoices go in the snapshot. Its API path is not shown for a service using its own session. Two entries of `services` at one address in one file are refused; added on top, a service with the id or the address of one in use replaces it in place. The settings file exported keeps both, as loaded.

*Settings & help → Organization → Services* shows each service and each value with its source: *Built-in* (PO Boost's default, e.g. a feature not given: `deny`) or *Organization settings (version N)*; its connection (1.75) shows *Not allowed yet* (**Allow PO Boost on {host}**), *Allowed · Open {service} and sign in*, or *Connected: signed in as {name}* with *Options from {service} (version N)*. New settings (file, link or **paste**, replacing those in use or added on top of them: [settings in layers](organization-settings.md#settings-in-layers)) show, before they are used, what changes in the services: added, removed, `origin`, features, scope; changes of `origin`, `manifest`, `channel`, `auth` or `scope`, and a feature turned on, are marked sensitive, in red.

**A service that moves to a new site (1.89.1).** A service keeps its `id` and gives its new address in `origin` (and in the companion's `url` when it has that legacy alias); its paths (`manifest`, `apiBase`, each action's endpoint) stay as they are. The new settings come through its `refreshSettings` action, *Refresh now* or a file. Their review shows the new `origin` as sensitive and any new name. Once applied:

- a settings **link** on the service's old site (a link's origin equal to the old `origin`, no longer used by Talentia, VDoc, the companion or another service) is read from the new site from then on, same path and query; the review lists it (*{service} moved to another site: the settings link … will be read from …*);
- the browser is asked once for the new site (**Allow PO Boost on {host}**, or **Later**: then *Settings & help → Services* and the popup offer it), the old site's permission is let go and the page script registered for the new site only;
- what PO Boost keeps for the service by its `id` stays: its confirmed manifest, its results waiting to be sent, what is turned off. A manifest at the new site with a lower `revision` than the one confirmed is refused (`svc.m.older`): keep it the same or higher. A different `provider` name is shown once for review.

Serving the new settings at the old site for a while (its settings path, its sign-in page) lets users who have not refreshed yet get them from there; one who never does must add the settings again (file, link or paste) once the old site is gone.

## Receipt plan (companion → PO Boost)

*Purchase orders → Active → Import receipt plan* reads a JSON file of at most 2 MB and 5,000 items. Unknown fields are ignored; anything else not as below refuses the whole file, saying where.

```json
{
  "schema": "companion.receipt-plan", "version": 1,
  "month": "2026-12", "generatedAt": "2026-12-14T07:30:00Z", "closesOn": "2026-12-16",
  "items": [
    { "ref": "rp_000001", "revision": 2, "status": "approved", "company": "999001", "poNumber": "97001", "lineId": "90000501",
      "unit": "day", "quantity": 19.75, "lineReceivedAtPlan": 17,
      "components": { "approvedThisMonth": 17.75, "carriedOver": 2, "advanceUsed": 0 }, "people": [{ "ref": "p_0001" }] },
    { "ref": "rp_000003", "revision": 1, "status": "confirmed", "company": "999001", "poNumber": "97003", "lineId": "90000503", "unit": "day", "quantity": 18 },
    { "ref": "rp_000004", "revision": 1, "status": "needs_attention", "reason": "line_unlinked", "company": "999001", "poNumber": "97004",
      "lineId": null, "unit": "deliverable", "quantity": null }
  ]
}
```

A complete example: [`companion-receipt-plan.sample.json`](companion-receipt-plan.sample.json).

| Field | Rule |
|---|---|
| `month` | `yyyy-MM`. A plan is taken only during its own month, until `closesOn` (or, without it, the month's due day as *Settings & help → Receipts* says it, the organization's `receipts` defaults included: its last day, the fiscal year's last month's earlier day). Another month's plan is refused. |
| `closesOn` | Optional, `yyyy-MM-dd`, not before the month. Receipts entered from the plan are dated within the month, never after it. |
| `ref`, `revision` | The item's stable id (letters, digits, `_ . : -`, 64 at most) and its revision; since 1.76, a person's share of a line: `<lineRef>/p/<opaque>` (1.76.1: the opaque part 12 lowercase hex digits, as the tracker makes it). Two items never share a `ref`; an acknowledgment names the item's `ref` as its `planRef`. |
| `status` | `approved`: in the review, ready once every check passes. `confirmed`: shown as *waiting for approval*, never received. `needs_attention` with `reason` (`line_unlinked`, `work_without_line`, `line_overrun`, `split_unknown`, `amendment_pending`, `transfer_to_confirm`; another code is shown as is): shown, never received. |
| `company`, `poNumber`, `lineId` | Talentia's codes. `lineId` is `null` only on an item needing attention. Two approved items never name the same line, except people's shares of it (1.76.1), with the line's own item beside them (what is carried over): the review adds their quantities up into one per Talentia line, never more than the line has left (*With the other shares of this line ticked, more than it has left*), and acknowledges each item as its own `planRef`. |
| `unit`, `quantity` | `day`: 0 to 500 in quarter days, only on a day line (unit `J`, or no unit and a unit price from 150 to 2,500). `month`: 0 to 500 in whole or half months, only on a month line (`M`). `deliverable` with `1`: only on a lump-sum line (no unit, a quantity of 1). `deliverable` with `null`: the line's remainder, worked out by PO Boost, on a line received by amount (no quantity) or a lump-sum line. |
| `lineReceivedAtPlan` | What the line had received when the plan was made, in the item's unit, computed from received amounts (`receivedFromAmount` below), up to 4 decimals. Required on `day` and `month` items to receive them. |
| `validated`, `received` | Optional (1.76): what the service validated on the item (a line, or a person's share of it) and what was received of it, in the item's unit, up to 4 decimals; shown *Received 8 of 16*. |
| `poLabel`, `lineLabel`, `components`, `people`, `approvedAt`, `waitingFor` | Shown only. A person's `name` is shown only when `features.peopleNames` is on (a service's `peopleNames` allowed). |

PO Boost keeps the last plan imported in the browser's storage (days, months and deliverables: a plan holds no amount) and deletes it once its month's receipts are due. *Remove* deletes it at once.

**Where it shows.** On Active, a banner says the plan's month, its counts, the last day its receipts may be dated, and the items whose PO the user's Talentia lists do not show (*Not found in your Talentia lists*); each PO named gets chips (*6 days approved (Example tracker)*, *4 days waiting for approval*, *Needs attention: …*); a PO's page lists its items. **Review & receive** opens the review (below); so do importing the plan and *Receive this month* while it is kept. The review and the banner's counts follow Purchase orders' owner view (1.86): under *Mine*, only the user's POs, those they manage and those of the colleagues they cover (tagged *Covering*, unticked); items on other people's POs are counted apart (*+ N on others' POs*), never read nor received. Under *Everyone's*, or for a plan scoped to a person, a PO or a line, they are offered, tagged *Not yours* and unticked. *Not found in your Talentia lists* is unchanged: it counts the POs the lists do not show, whoever they belong to.

**Checks.** When the review opens (1.74; until 1.73, a receipt screen's filling in), PO Boost reads each PO's lines in Talentia, then checks each approved item, in this order; any failure blocks the line, with its reason:

1. the plan's month is open today (today in the month, not after its end);
2. the line exists on the PO;
3. the unit matches the line (table above);
4. **stale-plan guard**: the line's `receivedFromAmount` read now equals `lineReceivedAtPlan` (within 0.001): any difference means something was received or canceled since the plan was made, and the user is asked to refresh the plan;
5. the quantity is not more than what is left on the line (its quantity less `receivedFromAmount`; on a line received by amount, its amount less what it received).

A line that passes is received **by quantity** on day, month and lump-sum lines (by amount only on a line received by amount). The user may lower it, never raise it; PO Boost's own checks still apply, the receipt date stays within the plan's month, and the user confirms; each receipt is entered, checked by Talentia and read back exactly as any other, once (see *The review* below).

## Snapshot (PO Boost → companion)

*Reports → Export for companion* (with `fileExchange` on) first reads Talentia's lists of every company of the scope (none listed: every company Talentia offers the user), as PO Boost's pages read them (its entry list, and its receipts function's *Tous*: to receive, received in full, closed), applied nowhere: since 1.76.2 the export covers **every PO of the scope, whoever raised it**, whatever lists PO Boost holds and whatever view (*Mine* or *Everyone's*) the user has open, which stays as it is. Before anything else is read it says what it will take (*83 POs · 26 suppliers · about 6 min*, the pace of the last export, else 4 s a PO) and any company whose lists could not all be read (refused, an error: *Only part of {company}'s POs could be read: the export will miss the others.*, with the POs PO Boost holds for it), with **Export** (**Export anyway**) or **Cancel**: a partial export never starts without saying so. Then it reads the lines (Talentia's view) and the history (*Révision*) of each PO, then saves a JSON file named `PO Boost - Companion snapshot_yyyy-MM-dd_HH-mm-ss.json`. It waits while Talentia's lists are being read or something is being written, and can be stopped. The user gives the file to the companion: PO Boost sends nothing.

**Faster, and in the background** (1.82). What it takes is said plainly before anything is read: the POs, the suppliers and companies, and what is left out and why (*99 left out: unchanged since the last export*; the companies read from PO Boost's own lists only, when Talentia's choice of companies could not be read, said in orange). Then:
- **Four POs at a time** (bounded: one at a time again after an error, each read tried again after a pause, `429` waited for longer; reads only, a write is never tried again).
- **Unchanged POs taken again**: an approved PO whose list row (status, amounts received and invoiced, last receipt, closing, block, receipt mode, label) is the same as at an export of the last 7 days is not read again; its lines and history are those read then, kept in this browser only (`chrome.storage.local`, 60 days, 5,000 POs at most; never in backups, never sent).
- **Background scans paused** while it reads (lists, prefetches, budgets), resumed after.
- **An honest estimate**: from the pace measured in this export, *Exporting 12/28 · about 1 min*.
- **Not blocking**: **Hide** leaves it running; a chip in the top bar says how far it is, with **Stop**, and once it is ready (*Export ready · Review*) the review opens from it, with a notification when PO Boost is not in front. One export at a time; another asked meanwhile says so.

Envelope: `{ "generator": { "name": "PO Boost", "version": "1.82.0" }, "schema": "companion.snapshot", "version": 1, "exportSchema": "1.3", "extractedAt", "talentiaUser", "scope", "pos", "lines", "receipts", "receiptLines" [, "invoices"] }`, at most 2 MB and 5,000 items. **Export schema** (1.79): a file is always `1.3`; sent live ([sendSnapshot](#sendsnapshot)), `1.4` to a service whose manifest lists `scopedSnapshot` in `features` (1.82), else `1.3` to one listing `autoReceipt`, else `1.2` exactly as before (no `autoReceipt`). `generator` (1.82) comes first in every document, a file's too: what made it, `name` always `PO Boost`, `version` PO Boost's (a service ignores what it does not know). Each document holds only these fields:

| Document | Fields |
|---|---|
| `pos` | `poNumber`, `company`, `id`, `label`, `poDate`, `supplierCode`, `supplierName`, `costCentre`, `nature`, `status`, `blocked`, `closed`, `closingDate`, `requesterLogin`, `creatorLogin`, `creationDate`, `latestReceiptDate`, `latestReceiptBy`, `lineCount`, `dayBasis`, `daysOrdered`, `daysReceived`, `ownerLogin`, `ownerSetBy`, `ownerSetOn`, `ownerVerified`, `links`, `linksSetBy`, `linksSetOn`, `autoReceipt` (1.3 and 1.4), `readAt` (1.4 only) |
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
- **`autoReceipt`** (export 1.3, PO Boost 1.79, tracker 0.34.0; 1.3 is 1.2 with this one field): `true` exactly when Talentia's *Réception manuelle* is off for the PO (its lists' `isReceptionManuelle` false: Talentia receives the PO itself when the supplier's invoice comes in; see the user guide, *Received automatically*), else `false`. Such POs are in the snapshot as any other PO in scope, with their receipts. The service marks a PO with `autoReceipt: true` and clears the mark on a later `false`; a marked PO is never offered in a plan nor listed in a person page's `pos`, and a scope naming only it answers `404`.
- **Export 1.4** (PO Boost 1.82, sent live to a service listing `scopedSnapshot`): 1.3 with `generator`, each PO's `readAt` (ISO UTC, when PO Boost read that PO's lines or history in Talentia; left out when it does not know, never guessed) and, for a [scoped send](#sendsnapshot), `scope.pos`: `{ "companies": [...], "suppliers": [...], "pos": [{ "po", "company" }] }`, the POs asked for and read now (no `pos`: the whole scope).
- **Linked POs** (export 1.2, PO Boost 1.70; 1.2 is 1.1 with these three fields): `links` is a list of `{ "po", "company", "relation", "verified", "pending" }`, those five fields only: the linked PO's number and company (any company, even outside the scope: number and company only), `relation` `previous` or `next` from this PO's point of view, `verified` `true` when PO Boost's signature on this PO's links text matched, `false` when that text failed verification, `null` when the link is only known in this browser, and `pending` `true` while it waits in this browser to be written in Talentia. `linksSetBy` is the login who last set this PO's links text (never a name) and `linksSetOn` its day (`yyyy-MM-dd`), `null` without one. The text's format: [linked-pos.md](linked-pos.md).

## The review (PO Boost 1.74)

An imported plan opens its review: each approved item is checked against Talentia when the review opens (the PO of the item's company, its lines, its receipts of the month). An item is **ready** (ticked), **to check** (unticked, tickable: a receipt already entered this month on the PO, or days not a multiple of 0.25), or **blocked** (more than what is left or nothing left, `lineReceivedAtPlan` not what the line received from its amounts within 0.001, unit not the line's, month closed past `closesOn` or this month's due day, PO being received in another tab, PO closed, blocked or not receivable in Talentia). The user may lower a quantity (quarter days, whole or half months), never raise it. Lowering is routine (1.76): no warning, and the rest stays to receive; a reason (`partial`, `correction`, `advance`) is asked only when the organization's settings say `receipts.askReason: true`, otherwise a lowered line's acknowledgment says `partial`. A review read for one person or one PO says so in its title (*Receive for Alex DURAND · December 2026*, *Receive on PO 97702 · December 2026*). The receipts are entered one PO at a time, by quantity, each checked in Talentia afterward; the first not confirmed stops the rest. Since 1.75, when the plan's service allows `sendReceipts`, the review's footer has **Send results to {service}** (ticked unless the user unticks it) and **Report blocked lines** (unticked): the receipts Talentia confirmed go back as [acknowledgments](#receipt-acknowledgments-sendreceipts) through the service's tab, or wait in the browser's outbox. Since 1.79.1, a line blocked as changed since the plan offers **Refresh the plan** (and so does the top of a review with no line ready): the plan is read again from the service's `reviewPlan` action through its tab, with the same month and scope, and reviewed again in place (the tab not reached: *Open {service}*, then read by itself once ready; a plan from a file: *Import a newer plan file…*). With no line ticked and **Report blocked lines** ticked, the main button is **Report {n} blocked lines**: only the blocked lines' feedback is sent (nothing entered in Talentia). With nothing to receive nor report, it is **Close**.

**Lock after receipt in the review** (1.77.1): per PO, a box in its header, **Lock this PO after this receipt (release the rest of its budget)** (Talentia's *Réception avec blocage*, offered only when Talentia's menu for the PO offers it, unticked): the PO's last receipt, after which it leaves Talentia's receipts list, what it releases said over all its lines and confirmed with a box per locked PO. Its acknowledgment carries `final: true` where the service takes it (below, *Final receipts*).

## Connected services (`companion/1`, PO Boost 1.75)

A service of `services` with `channel` `companion/1` and `auth` `session` works with PO Boost **through its own site, in the user's browser, with the user's own session there**. The service never calls Talentia, nor PO Boost: its page offers, PO Boost asks, the user confirms.

### Permissions and the page script

- **Permissions.** `scripting` (no install warning on its own), and the service's `origin` as an **optional host permission**, asked when the user clicks **Allow PO Boost on {host}** (Settings & help → Services, the toolbar popup, or right after settings adding the service are saved). It can be declined. **Disconnect** lets it go (and forgets the service's confirmed manifest); removing the service from the settings lets it go too. No `activeTab`, no `identity`, no static content script; `externally_connectable` allows nothing, and PO Boost has no `onMessageExternal`.
- **The page script** (`service/page.js`) is registered for that origin only, once allowed: `{ id: "svc-<id>", matches: ["<origin>/*"], runAt: "document_start", allFrames: false, world: "ISOLATED" }`, kept across sessions, unregistered when the service, its permission or the feature is gone, and reconciled with the settings each time the browser starts (and each time PO Boost's background starts: registered again if missing). Tabs already open get it at once when the site is allowed. It says `svc-ready` as it starts (1.77.1): the background keeps that tab and document (session storage) for PO Boost's own requests. A tab of the service where no page script answers (opened before PO Boost was installed, updated or reloaded: the browser starts registered scripts on new pages only) gets it again from PO Boost's request itself (`chrome.scripting.executeScript`, the same file, top frame, isolated world, on the service's own origin only), waited for 3 s, then the request made once more; a copy cut off from an earlier PO Boost steps aside, a connected one only says ready again.
- **What it does, and nothing else:** (a) the page channel below; (b) same-origin requests PO Boost asks for: `fetch(sameOriginUrl(path), { credentials: "same-origin", redirect: "manual" })`, the path resolved against the origin taken when the script started, never the page's base address (a `<base>` the page adds changes nothing, 1.75.1), refused unless it stays on that origin, every answer saying that origin with `X-Companion: po-boost/1` and `X-Companion-Version: <PO Boost's version>` (1.82, e.g. `1.82.0`) on every request; on a POST also the antiforgery token (`GET antiforgery.path` → JSON `field`, read just before, never kept), the manifest's `postHeaders` (`X-` names, fixed values), and `Idempotency-Key` when there is one. It never reads the page (its DOM, forms or cookies), never stores anything, and never calls another origin. Of what PO Boost keeps it reads two things (1.100): whether PO Boost's data was locked because another person signed in to Talentia (`dataLock`), and which data it is, a new mark once all of it was deleted (`dataGeneration`); before its first request and again right before the POST, once the token is read. Locked, changed since the page that asked, or not readable: nothing is sent (`locked: true`), and the results keep waiting for their owner.
- **Paths**: relative to the service's origin (one leading `/`, never `//`), plain segments (no `.` or `..`, nor `%2e`, `%2f`, `%5c`, `%00`), no scheme, backslash, space or fragment; the only query parameter is `month` (`yyyy-MM`), plus an `openPage` action's fixed plain values. **Sizes**: a channel message 64 KB, the manifest 64 KB, a plan 2 MB, other answers and bodies 2 MB.
- **Messages inside PO Boost** (`chrome.runtime`): every handler checks `sender.id` is PO Boost's own; the background takes `svc-ready`, `svc-hello` and `svc-offer` only from the page script in the top frame of a tab whose origin is an allowed service's, and `svc-request`, `svc-result`, `svc-open`, `svc-follow` only from PO Boost's own pages, for the data the page that asks opened with (1.100: once another person's, a request is dropped and `svc-open` only opens PO Boost); the page script takes `svc-fetch`, `svc-result` and `svc-ping` only from PO Boost's pages or background. Each message is checked against its shape; anything else is ignored. A request through a given tab (an offer's, the popup's) is made only when that tab shows the service's site, and an answer is taken only when it says the service's origin (1.75.1). **PO Boost's own requests** (its manifest, a plan, results, a snapshot, settings: started by the user in PO Boost) do not depend on the page's `hello` (1.77.1): they go to any tab of the service's origin where PO Boost's page script is ready, the one ready last first, with every check above (the expected origin in each message, the document when known, the page script's own origin check, same-origin fetch only); the `hello` and its nonce still gate the page's offers, and nothing changes in what a page can trigger. Not reached: **no tab** (`svc.err.noTab`) or **signed out there** (`401`, `svc.err.signIn`): **Open {service}** (its tab brought forward, else opened on its home page); **a tab, but no page script answering even started again**: *Signed in, but PO Boost can't reach the page: reload the {service} tab once* with **Reload tab** (`svc.err.unreachable`). A dialog waiting for the service (results, a plan, a snapshot, settings, a review's results) tries again by itself each time a tab of the service is ready (`svc-ready`, `hello`) and every 5 s for 3 minutes: green then, *Connected to {service} · ready to send*, and the request already asked made by itself. The popup is never needed.

### The page channel

`window.postMessage` on the page's own window: `{ "channel": "companion", "v": 1, "type", "id", "nonce", "payload" }`. PO Boost's page script accepts a message only when `event.source === window`, `event.origin` is the service's origin, `channel` and `v` match and it is 64 KB at most; a frame's message, another origin's, or one with another nonce is ignored.

| `type` | From | `payload` |
|---|---|---|
| `hello` | the page, on each arrival on one of its pages (a load, or an in-app navigation; the load's own random `nonce`) | `{ "provider", "version", "manifest", "context" }`: `provider`, `version` and `manifest` informative; `context` (1.76) what the page shows, below |
| `hello-ack` | PO Boost, the page's `nonce` echoed, when the service is allowed and `pageHandoff` is allowed | `{ "product": "PO Boost", "version": "1.75.0", "protocols": [1], "configured": true }` |
| `offer` | the page, with the acknowledged `nonce` | `{ "action": "reviewPlan" \| "sendSnapshot" \| "refreshSettings", "month"?: "yyyy-MM", "scope"?: { "personId" } \| { "po", "company"? } \| { "po", "line" } }` |
| `progress` | PO Boost (1.82), the offer's `nonce` echoed, while it still works on a `sendSnapshot` or `reviewPlan` offer: 30 s after the offer, then every 30 s at most | `{ "action": "sendSnapshot" \| "reviewPlan", "step": "reading" \| "review" \| "sending", "done"?, "total"? }`: POs read of those to read, while reading; nothing else. A page that does not know it ignores it |
| `result` | PO Boost, to that tab if still open (late too, below) | `{ "action", "status": "done" \| "cancelled" \| "failed", "summary" }`: counts only, e.g. `3 receipts · 54.75 days`; `failed` with `busy`, `rate`, `not allowed`, `not offered` or `invalid` when the offer is refused at once, `scope` (1.82) when a scoped snapshot names no PO PO Boost can read |

**The page's context** (1.76): `{ "kind": "person", "personId", "personName" }` (the service's id of a person, `^[A-Za-z0-9-]{1,64}$`, and their name, plain text, 80 characters at most, shown only), `{ "kind": "po", "po", "company"?, "line"? }` (a PO's number and line, `^\d{1,12}$`, the company's code), `{ "kind": "list" }`, or `{ "kind": "none" }` (nothing the user may receive there: their own work, no right, acting as someone). Anything else is taken as `none`. PO Boost keeps the latest context of each tab and page, in the browser session only, for its popup, with the address of the page it was said on (origin, path and query; 1.76.1): the popup uses it only while the tab still shows that page (and that document, when the browser tells), otherwise the list's; it never reads the page's content to tell it. A page whose context is not known yet says `none`, then its context once known (the tracker: within 3 s, else `none`); a new hello replaces the previous one. An offer's `scope` is checked the same way. The manifest's optional hints (`?context=&page=`) are not used: PO Boost filters the actions itself.

Each reply carries a fresh `id`. An offer needs its feature allowed (`reviewPlan` ↔ `receivePlan`, `sendSnapshot` ↔ `sendSnapshot`, `refreshSettings` ↔ `settingsRefresh`), the action in the confirmed manifest (once there is one), at most **5 offers a minute per tab**, and **one at a time** (a review under way: `failed` `busy`). It opens PO Boost on the matching review (an open PO Boost tab is focused, else one is opened). **Nothing is applied or sent before the user confirms there.**

**An offer under way** (1.82): kept while PO Boost's tab still works on it, that is while its review is open (reading in Talentia, waiting for the user, sending): the tab says so every 10 s, and the offer ends 2 minutes after the last time it did (PO Boost's tab closed: at once, `cancelled`), **2 hours after the offer at most**. No fixed time limit otherwise. Its result goes back to its page whenever it comes, even after those 2 hours, unless another offer started since (the page then takes it while it is still open, with the same `nonce`); after them, the service's page may offer again.

### The manifest

`GET {manifest}` through the service's signed-in tab (`ETag` / `304` honored):

```json
{
  "schema": "companion.manifest", "version": 1, "revision": 28000000,
  "provider": { "name": "Example tracker", "version": "0.28.3" },
  "user": { "name": "Jane DOE" }, "openMonth": "2026-12", "closesOn": "2026-12-16",
  "antiforgery": { "path": "/api/antiforgery", "header": "X-XSRF-TOKEN", "field": "token" },
  "postHeaders": { "X-Act-As-Session": "none" },
  "actions": [
    { "id": "reviewPlan", "kind": "reviewPlan", "label": { "en": "Review & receive this month's plan", "fr": "…" },
      "endpoint": { "method": "GET", "path": "/api/po-boost/receipt-plan", "query": ["month", "personId", "po", "company", "line"] } },
    { "id": "sendReceipts", "kind": "sendReceipts", "label": "Send receipt results", "endpoint": { "method": "POST", "path": "/api/po-boost/receipts" } },
    { "id": "sendSnapshot", "kind": "sendSnapshot", "label": "Send Talentia data",
      "endpoint": { "method": "POST", "path": "/api/talentia/snapshots", "apply": "/api/talentia/snapshots/{id}/apply", "discard": "/api/talentia/snapshots/{id}/discard" } },
    { "id": "refreshSettings", "kind": "refreshSettings", "label": "Check for new settings", "endpoint": { "method": "GET", "path": "/po-boost/organization.json" } },
    { "id": "toReceive", "kind": "openPage", "label": "Open To receive", "endpoint": { "path": "/projects", "query": { "tab": "receive" } } }
  ]
}
```

- `revision` is required (an integer); a revision lower than the one confirmed is refused. Kinds: `reviewPlan` (GET), `sendReceipts` (POST), `sendSnapshot` (POST), `refreshSettings` (GET), `openPage` (navigation), `poInfo` (GET, 1.82, [below](#poinfo)), `hierarchy` (GET, 1.89, [below](#hierarchy)). PO Boost uses each kind's fixed method: an action declaring another is left out, as are an unknown kind, a path that is not a plain same-origin one, or a query other than `month` (`openPage`: fixed plain values). At most 12 actions; labels 60 characters, `en`/`fr` or one text.
- The actions offered are capped by the settings' `features`.
- **Reviewed before use.** The first manifest, and every new revision changing anything visible (an action added or removed, a label, an endpoint, the antiforgery check, `postHeaders`, the provider), is shown before and after: **Apply** / **Keep current**. New actions, endpoints, the antiforgery check and `postHeaders` are marked sensitive, in red. Until applied, the last confirmed one stays in use. The confirmed manifest is kept in `chrome.storage.local`, per service.
- `features` (tracker 0.33.0, PO Boost 1.77): optional, a list of short tokens (`^[a-zA-Z][a-zA-Z0-9]{0,39}$`, 32 at most, others left out); unknown ones are ignored. `finalReceipt`: the service takes `final` on acknowledgments. `autoReceipt` (tracker 0.34.0, PO Boost 1.79): the service takes snapshots of export schema 1.3 and the feedback `auto_receipt` (below). `scopedSnapshot` (PO Boost 1.82): the service takes export schema 1.4 and [scoped sends](#sendsnapshot). Not shown in the options' review (it decides no address).
- `query`: the parameters PO Boost fills, as a list (`["month", "personId", "po", "company", "line"]`, 1.76.1; `company` since 1.76.1, sent with `po` when the page or the offer says it, as one PO number may exist in two companies: `^[A-Za-z0-9_-]{1,20}$`; an endpoint not listing it reads the PO without it) or `{ "month": "yyyy-MM" }`; PO Boost sends only those listed (a person's or a PO's plan is never read as the whole list), each by its pattern; any other name leaves the action out.
- Shown: `user.firstName` (1.76), else `user.name` (never a login), `openMonth`, `closesOn`, and `nextClosesOn` (1.82: the next deadline, `yyyy-MM-dd`; preferred to `closesOn` when given); the service's own texts are plain text only.

### reviewPlan

`GET` the action's path (with `month`, the offer's own, else the manifest's `openMonth` (1.76.1), and since 1.76 the scope: `personId`, or `po` (with its `company`, 1.76.1), or `po` and `line`, never `company` and `line` together) through the tab, `ETag` honored (1.75.2: per service, sent only for that service's plan still kept; 1.76: per service, month and scope; a `304` otherwise, or without an ETag sent, means the plan is read again in full once, then refused); `404 not-found` (out of the user's scope, or their own work): *Nothing you can receive here*; `400 plan.filter-invalid` (1.76.1): *This page's link isn't valid for receiving: reload the page.* → the [receipt plan](#receipt-plan-companion--po-boost) as a file is → the [review](#the-review-po-boost-174), its source *From {service} · read live at HH:mm · plan of …*.

**A closed month received anyway (1.90).** A service may let a user receive in a month it has closed (receipts are dated today: the current calendar month only). It refuses the plan with `400 plan.closed` and `args` `{ "month": "yyyy-MM", "closesOn": "yyyy-MM-dd", "reason": "closed", "overridable": true, "closedOn": "yyyy-MM-dd" }`; a month not open yet stays `400 plan.future-month` with `{ "month", "reason": "notOpen", "overridable": false }`, refused even when asked anyway. Only `reason` `closed` with `overridable` `true` (the JSON value), a valid `closedOn` and the month asked offer **Continue anyway** beside **Close** (its popup, after 2 s, says what it does); anything else, or an older service without these fields, shows the refusal as before. The service's `title` is shown only as *{service} says: …*.

**Continue anyway** first shows PO Boost's own warning (*This period is theoretically over (closed on {closedOn}). The receipt may fail if Finance has already closed this period in Talentia.*), then **Continue** asks the plan again with `acknowledgeClosedPeriod=true` added to the same query (any scope; `If-None-Match` too, the ETag being the month's own: a `304` reuses the plan kept). The answer is the usual plan, with `override` `{ "closedPeriod": true, "closedOn": "yyyy-MM-dd" }` and a `warning` PO Boost ignores (it says it in its own words, from the refusal's `closedOn`, a `304` included). The review, its confirmation and its sending keep the warning in view. That plan is never kept in the browser: it is for that review only; closing it, the next plan is asked without the flag (refused again). Talentia refusing the receipt is said as any other (*Not entered*, its reason), never tried again by itself. The acknowledgments sent after (`companion.receipt` v1) are unchanged: no field added; the service's answer may carry `override`, ignored.

### Receipt acknowledgments (sendReceipts)

After the review, one acknowledgment per receipt Talentia confirmed, its lines those the user ticked (by quantity), its Talentia receipt number read back from the PO's history (never guessed: unread, the acknowledgment is left out). `POST` the action's path, JSON, `Idempotency-Key: <company>:<poNumber>:r<receiptNo>:<date>:<first 12 hex digits of SHA-256 of the lines>` where the lines are `lineId=unit:quantity` (quantity up to 4 decimals, no trailing zeros) sorted and joined by `;`:

```json
{ "schema": "companion.receipt", "version": 1, "company": "999001", "poNumber": "97601", "talentiaReceiptNo": "3", "date": "2026-12-14",
  "lines": [{ "lineId": "9760101", "unit": "day", "quantity": 6, "planRef": "rp_a", "planRevision": 2 }],
  "outcome": "received", "reason": "partial", "talentiaUser": "jdoe", "verified": true }
```

`verified` (1.76) is `true` only for a receipt PO Boost read back in Talentia (on its list, then its number in the PO's history): the service counts it as confirmed, and the review says *Confirmed in {service}* once the service took it (`201`/`200`). `reason` is `partial` for a lowered line unless the organization asks for reasons. With **Report blocked lines**, a line PO Boost could not receive is reported alone (`outcome` `not_found` or `check_failed`, no receipt number, `quantity` `null`, `verified` `false`), keyed `<planRef>:<planRevision>:<outcome>`. Days only: no amounts, no names.

**POs received automatically** (tracker 0.34.0, PO Boost 1.79). A plan item on a PO Talentia receives by itself when invoiced (`isReceptionManuelle` false) is blocked in the review (*Received automatically by Talentia when invoiced: nothing to receive by hand*). To a service whose manifest lists `autoReceipt` in `features`, PO Boost says it with the review's results, whether **Report blocked lines** is ticked or not: one feedback per such item, `outcome` `auto_receipt`, its line's `quantity` `null`, `verified` `false`, no `talentiaReceiptNo`, no `final`, no `reason`, keyed `<planRef>:<planRevision>:auto_receipt`, through the same outbox and sending as the other results (never also as `check_failed`). In a review with something to receive, it is sent with the results once the receipts are entered. A review with nothing to receive but such items shows them blocked, with their reason, and one button instead of **Receive**: **Tell {service}**, which sends their `auto_receipt` feedback (the same outbox and sending) and enters nothing in Talentia; then *{service} now knows these POs are received automatically by Talentia.* Without the feature: as in 1.78, blocked in the review and reported (as `check_failed`) only with **Report blocked lines**; an `auto_receipt` already waiting is not sent to a service whose manifest no longer lists the feature. The service's refusals of one, kept with it and never sent again by themselves: `409 poboost.idempotency-conflict` (*{service} already has a different result for this line; nothing was changed.*), any `400` (`poboost.final-invalid`, `poboost.schema-invalid` with `args.field`: *{service} refused this result's details.*). A replay with the same content gets the first answer. `po.auto-receipt` (tracker 0.35.1: the service knows the PO is received automatically by Talentia), for any result: *{service} knows this PO is received automatically by Talentia: nothing to receive by hand.*, kept with it, never sent again by itself.

**Final receipts** (tracker 0.33.0, PO Boost 1.77). A receipt PO Boost entered as a final receipt (Talentia's *Réception avec blocage*, the review's **Lock this PO after this receipt**, 1.77.1), read back (the PO out of the receipts list, its received amount grown by the receipt's) and verified, carries a top-level `"final": true`: on every acknowledgment of that receipt (one receipt: `company`, `poNumber`, `talentiaReceiptNo`; PO Boost sends one per receipt, its people's shares as its lines). Only to a service whose manifest lists `finalReceipt` in `features` (before 0.33.0 the field is unknown to it); never `final: false`; never on feedback (`not_found`, `check_failed`) or an unverified receipt. The service's `201`/`200` may carry `final` and `poClosedInTalentia` (`on`, `receiptNo`, `talentiaUser`): taken, not relied on. The service then never offers that PO again (a scope naming only it: `404 not-found`). Its refusals are kept with the result, never sent again by themselves, as for the other `409`s.

**The outbox.** Acknowledgments wait in `chrome.storage.local` (500 entries, 90 days) until sent: at once when **Send results to {service}** is ticked and its tab is open, else from Active's banner, the popup's *N results waiting to send*, or Settings & help → Services, each time after the user confirms. `201` or `200` (a replay): sent. `409 poboost.idempotency-conflict`, `403 poboost.own-work`, `404 poboost.po-unknown`, `400 poboost.schema-invalid` (and, for an `auto_receipt`, any `400`): kept with the reason, dropped only when the user asks. Anything else (sign in, acting as someone, too many requests, no tab) stops the sending and leaves the rest waiting.

### sendSnapshot

The [snapshot](#snapshot-po-boost--companion) built as for the file (days only, the service's `scope`; export schema `1.3` when the manifest lists `autoReceipt`, else `1.2`), shown first (its counts, *days only*) → **Send for checking**: `POST` the action's path, `multipart/form-data`, the JSON in part `files` → the dry run's summary (`report.plan` counts, receipts flagged, proposals, closed months filled, suppliers created, the companies outside the service's scope from `report.parse`, `beforeGoLive` and `incomplete`) → **Apply** (`POST apply` with the dry run's `id`) or **Discard** (`POST discard`); closing the dialog discards. Then the applied result (`report.result`). The snapshot's `source` stays `file` on the service's side.

**Scoped send** (1.82, only to a service whose manifest lists `scopedSnapshot`; without it an offer's scope is ignored and the whole export runs, as before). An offer `{ "action": "sendSnapshot", "scope": { "po", "company"? } | { "personId" } }`, or **Refresh from Talentia** on a PO's figures ([poInfo](#poinfo)), reads only those POs, in Talentia now (never taken from an earlier export), and sends export 1.4 with `scope.pos`:
- **A PO**: that PO. **A person**: the POs of that person's page's last `hello` (`context.pos`, at most 10); no such hello, or none listed: nothing.
- Only POs inside the service's `scope` are read; the others are listed to the user (*company {company} is outside the scope set in your organization settings*, *its supplier is outside the scope…*, *not found in your Talentia lists for this company*), never sent.
- None left (an unknown or empty scope, a PO line, every PO outside): said (*{service} asked for some POs only, but did not say which ones PO Boost can read: nothing is sent. …*) and `failed` `scope`; never the whole export instead.
- The dry run is reviewed as any other (*Only these POs: 97701 (999001).*); acting as someone in the service, nothing is sent (`403 actas.blocked-companion`).

### refreshSettings

`GET` the action's path through the tab → the [same before/after review](organization-settings.md#settings-in-layers) as settings added on top, its source *{service}'s page*. **Refresh now** reads it again **through the service's tab** (never anonymously).

### openPage

The service's tab goes to the action's path (its fixed parameters). Nothing is read or sent. Since 1.82 a query value may be exactly `{po}` or `{company}`: filled with that PO's, checked by its pattern; such an action (`openPo`) is offered only on a PO (**Open in {service}** on its figures, below), never as a page of its own.

### poInfo

(1.82) `GET {path}?po=&company=` through the service's tab, when PO Boost's PO page opens, for each service whose confirmed manifest declares a `poInfo` action and allows `receivePlan`; never kept. Its answer (`ETag` not used; plain text everywhere, unknown fields ignored):

```json
{ "po": "97701", "company": "999001", "unit": "day", "lang": "en", "ordered": 20, "validated": 8, "received": 2, "toReceive": 3,
  "closesOn": "2026-12-31", "stale": true, "syncedAt": "2026-12-15T06:00:00Z",
  "rows": [{ "personName": "Alex TEST", "month": "2026-12", "status": "toReceive", "validated": 5, "received": 2, "toReceive": 3 },
           { "personName": "Others", "month": "2026-12", "status": "received", "validated": 1, "received": 1, "toReceive": 0 },
           { "personName": "Sam TEST", "month": "2026-12", "status": "overPo", "validated": 2, "received": 0, "toReceive": 2 }],
  "notes": ["3 validated days to receive by 2026-12-31"] }
```

Shown as *From {service}*: its figures in days, its deadline, its rows and notes **as the service gives them**, in its user's language (`lang`: `en` or `fr`; a row named *Others* or *Autres* is the service's own, shown as it is). A row `overPo` (tracker 0.36.3: validated days beyond what the PO can still take) is said (*2 days are beyond what this PO can still take. They can’t be received on it: they need a new PO or a new line.*), its days to receive shown `—`: **never offered to receive**. Then what the manifest offers: **Receive these days** (the service's receipt plan for that PO, reviewed in PO Boost), **Refresh from Talentia** when `stale` is `true` and the service takes [scoped sends](#sendsnapshot), **Open in {service}** (`openPo`, else the answer's `url` on the service's origin). `404`: *{service} doesn’t follow PO {po}, or it isn’t among the POs you see there.*; `400 poboost.po-info-invalid` (`args.field`) or an answer not about that PO: *{service} answered, but not in a form PO Boost can read.* Days only; nothing is sent from this panel.

**The PO's project and lines** (1.89). The answer may also carry the PO's `project` (`{ "code", "name", "kind" }`, `kind` `project` or `initiative`) and its `lines` (200 at most): `{ "number", "from", "to", "budgetLine": { "code", "fiscalYear" } | null, "project" }`, `from` and `to` as `yyyy-MM`. Shown under the figures: *This PO pays for* its project, then *Its lines*, each with its months, its budget line and year, or *To confirm* when it has none, and its project when it differs from the PO's. Both optional: an answer without them shows as before. Codes and labels only; a field PO Boost does not know is ignored.

### hierarchy

(1.89) `GET {path}[?fy=yyyy]` through the service's tab, when the user opens *Finance → Budgets → By project* (*Budget lines and projects* before 1.93), for each service whose confirmed manifest declares a `hierarchy` action and whose `features.hierarchy` is `allow` (denied unless the settings allow it); never kept. The endpoint's `query` may list `fy`, `budget`, `project`, `po` and `company`: PO Boost sends only `fy` (the year chosen, when listed) and filters on its side; another name is skipped. Its answer, at most 2 MB and 20,000 nodes (beyond: *Too large to show in full*, said, never cut in silence):

```json
{ "fiscalYear": 2026,
  "budgetLines": [{ "code": "BUD-TEST-1", "fiscalYear": 2026, "label": "Test budget line",
    "days": { "ordered": 25, "consumed": 23, "validated": 20, "received": 18 }, "resourceCount": 2, "issues": [],
    "projects": [{ "code": "PRJ-TEST", "label": "Test project", "kind": "project", "status": "running", "days": { … }, "resourceCount": 2, "issues": [],
      "orders": [{ "number": "97701", "company": "999001", "from": "2026-01", "to": "2026-12", "days": { … }, "resourceCount": 2, "issues": ["nearOrdered"],
        "orderLines": [{ "number": 1, "from": "2026-01", "to": "2026-06", "unit": "day", "days": { … }, "resourceCount": 1, "issues": [] }] }] }] }] }
```

A budget line or project `code` may be `null` (*Budget line to confirm*, *No project yet*); `received` may be `null` (shown `—`); `issues` known to PO Boost are said in its words (`budgetToConfirm`, `noLine`, `nearOrdered`), another one is shown as given. Only these fields are read: no name, no presence, whatever else the service adds is left out. Shown as a tree (budget line → project or initiative → PO → PO line), in days, with its totals, a filter and the year; a PO Talentia lists opens on its page. `404`: *{service} has no purchasing data for you.*; `400 poboost.hierarchy-invalid` (`field`): the service's refusal, said; an answer not in this form: *{service} answered, but not in a form PO Boost can read.* Nothing is sent from this view.

### After a receipt (1.82)

- **The plan kept is read again**, quietly (its `ETag`), after any receipt (a review's, or one entered by hand), when it was read live from a service: what was received leaves it.
- **Tell {service} about this receipt**: after a receipt entered by hand on lines a kept plan has approved items for, offered for 30 s; taken, an [acknowledgment](#receipt-acknowledgments-sendreceipts) like a review's (its number read back in Talentia, never guessed), through the same outbox. Never sent by itself.
- **Not found in your Talentia lists**: the review groups them by why, in plain words: Talentia does not let the user list that company; a company not among those listed (add it in Settings & help); not among the open POs (received in full or closed: *Closed* shows it once read); or not listed for the user at all (someone else raised or receives it, or it is not approved yet).

### Several services (1.75.1)

A request is handled with the service that made it, from start to end: its manifest, its tab, its scope and invoices (a snapshot), its name and `peopleNames` (a plan's review), where its results go and under which service they wait. The plan kept remembers the service it came from; a plan without one (kept before 1.75.1) or whose service is gone is never given one by default: its review asks whose it is, or *None* (results sent nowhere), 1.75.2. Each `svc-fetch` and `svc-result` names the service's origin, and the page script refuses one meant for another; they go to the document that said hello when the browser tells which (`documentId`). For files, where no service asked, PO Boost uses the only service allowing it, or asks which one when several do (**Import receipt plan**: whose plan it is; **Export for companion**: the service it is for).

### The popup

On a tab whose origin is an allowed service's, PO Boost's toolbar icon opens its popup (`chrome.action.setPopup` per tab; everywhere else the icon opens PO Boost). Since 1.76, one thing at a time:

- **One status line**, which never wraps: *Connected as {firstName} · receive by {closesOn}*; *Sign in on this page, then click again*; or, PO Boost not allowed there, one button: **Allow PO Boost on this site**.
- **One main button**, from the page's context and the plan read for it now (silently: its `ETag` per service, month and scope): a person, **Receive 16 validated days for Alex DURAND** (*PO 97701 · December · you check before anything is entered*); a PO, **Receive 5 days on PO 97702**, a PO line, **Receive 5 days on one line of PO 97702** (*Received 8 of 16 so far · you check first*); a list, **Receive 12 validated days (3 POs)**. Context `none`: no button. Nothing approved: a calm note, *Nothing to receive yet* with *{n} lines waiting for validation*, *{n} lines to check on the tracker* or *Nothing to receive for {month}*; a plan PO Boost cannot read is said so; out of scope (`404 not-found`): *Nothing you can receive here*. On a person's or a PO's page, under that note, **Receive in Talentia anyway…** (1.77): PO Boost opened where one receives by hand, nothing sent to the tracker. A PO: that PO, **Receive** open (`company` too when given). A person: their POs from `context.pos` (tracker 0.33.0: `[{po, company}]`, at most 10, only those the viewer may receive, omitted otherwise; each checked like a PO context's, the rest ignored): one opens its **Receive**, several open **To receive** showing exactly those; without `pos`, **To receive** filtered by the person's name (their family names in capitals, else every word; accents and case aside); nothing matching, the whole list, said so. The extension builds PO Boost's address itself from those checked parts (`lib/service-popup.js` `anywayRoute`, `anywayHash`). The tracker's options changed (a new revision changing what PO Boost shows or where it sends): the one button is **Review the tracker's new options**; unchanged ones are kept silently.
- **By tomorrow** (1.82): when the next deadline (`nextClosesOn`, else `closesOn`) is today or tomorrow and something is left to receive, one red chip under the status line: *Receive by tomorrow ({date})*.
- *{n} receipts not sent to the tracker yet · **Send***, only while the outbox has some.
- **More**: *Update the tracker from Talentia* (the snapshot's dry run, then apply or discard), never suggested after receiving.
- Footer: icons for Talentia and PO Boost. **Disconnect** is in Settings & help → Services only.

It writes nothing: each action opens PO Boost on its review, where the user checks and confirms. When a service's request opens PO Boost, the organization settings' links and services' pages are read again silently too (every 30 minutes at most); only a change is said, once no dialog is open (**Review**: the same before/after review as *Refresh now*).

### Errors

| Answer | Said |
|---|---|
| `401`, or a redirect (to a sign-in page) | Sign in on {service}, then try again. |
| `403 companion.same-origin-only`, `403 forbidden` (no `X-Companion`), any other `403` or `400` without a known code | {service} refused the request from PO Boost (version or setup): update PO Boost or ask the service's administrators. |
| `400 companion.unsupported-version` | {service} does not accept this version of PO Boost's requests: update PO Boost or ask the service's administrators. |
| `409 actas.changed`, `403 actas.blocked-companion` | You are acting as someone in {service}: stop acting as them, then try again. |
| `400 request.antiforgery` | {service} refused the request's security check: reload its page, then try again. |
| `400 plan.future-month`, `plan.closed`, `month.invalid` | {service} has no plan to take for this month (not open yet, or closed). A closed month the service lets the user override (1.90): also **Continue anyway** ([above](#reviewplan)). |
| `409 poboost.idempotency-conflict` / `403 poboost.own-work` / `404 poboost.po-unknown` / `400 poboost.schema-invalid` | Each said plainly; the result kept to drop. |
| `404 not-found` | Nothing you can receive here. |
| `409 poboost.po-closed-in-talentia` (`po`, `on`) | {service} already has PO {po} closed in Talentia since {on}: nothing more can be received there. |
| `409 poboost.final-not-cancellable` | A final receipt can't be canceled. |
| `409 poboost.final-mismatch` (`po`, `receiptNo`) | {service} recorded receipt {receiptNo} of PO {po} as final, but this result was not marked final. |
| `400 poboost.final-invalid` | {service} refused the final receipt's details. |
| `400 plan.filter-invalid` | This page's link isn't valid for receiving: reload the page. |
| `400 poboost.po-info-invalid` (`field`) | {service} answered, but not in a form PO Boost can read. |
| `400 poboost.hierarchy-invalid` (`field`) | {service} refused the request from PO Boost (version or setup): update PO Boost or ask the service's administrators. |
| `429` | Too many requests to {service}: wait a minute. |
| No tab, or no answer | Open {service} and sign in, then try again. |

The service's own `title` is shown after the message, as plain text only.

## Later phases

A `companion` block's `apiBase` stays kept and shown only, and its `auth` is ignored (1.81): no version plans to use them, services replace them. Any change to a service's `origin`, `auth` or `scope` needs the user's approval.

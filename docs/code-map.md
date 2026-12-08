# Code map

Where each part of PO Boost lives, for contributors. Paths are from the repository root.

| Path | Role |
|---|---|
| `extension/_locales/` | The manifest's short description and toolbar tooltip in English (`en_US`, the default) and French: the store lists PO Boost in these languages |
| `extension/boot.js`, `extension/org.js` | Start: the organization settings saved in this browser (or a development build's), then the application, or the setup when there are none |
| `extension/lib/org-config.js` | Organization settings, without UI: read from a file, a link or typed in, checked, normalized, exported; the demo's |
| `extension/views/setup.js` | The setup: a settings file, a link (never a page of Talentia or VDoc, never through a redirect), the addresses typed in, or the demo; shown in full (VDoc's names and states, starter lists, what changed) before used; the browser's permission for those addresses only |
| `extension/lib/host-access.js` | The browser's access to sites: the permission pattern of an address (never a wildcard), and access no longer needed by the settings saved now removed (after a setup, a review left, all data deleted) |
| `extension/lib/vdoc/settings.js` | VDoc's application as the organization names it: its pages, list titles and final states |
| `extension/lib/talentia/line-seed.js` | The organization's starter line lists, offered before Talentia's own are read |
| `extension/lib/demo/engine.js`, `extension/lib/demo/scenario.js` | The demo: the test copy of Talentia and VDoc answering PO Boost's requests in the page, with made-up purchase orders and templates; its data kept in the page (`lib/store.js` `useDemoArea`) |
| `extension/lib/demo/talentia.js`, `vdoc.js`, `data.js`, `fixtures.js`, `organization.js`, `fixtures/` | The test copy of Talentia Finance and VDoc, from synthetic pages and answers: the same in Node (`dev/mock-talentia/server.mjs`, the tests) and in the demo |
| `extension/lib/demo/guard.js`, `extension/ui/open.js` | The demo's addresses, never opened in a tab |
| `extension/lib/cover.js` | Covering for colleagues, without UI: whom the user covers for, whether a PO counts as theirs (covered, or managed by them), the colleagues the lists show; **Show only**'s colleagues covered for, and whose POs it keeps |
| `extension/lib/palette.js` | Quick search, without UI: what matches a query (a PO number first), best first, in groups |
| `extension/ui/palette.js` | Quick search: the box (Ctrl+K, the top bar's Search), what it finds in PO Boost's data, the keyboard |
| `extension/ui/full-list.js` | Talentia's full list (*Tous*) for the Finance pages: read when signed in and older than 10 minutes, its status and what the figures cover; their status filter |
| `extension/lib/renew.js` | Renewing a PO, without UI: the next period, a description's periods rewritten for it as they were written, the renewal draft, when renewing is suggested (unless hidden or postponed) and whether it was done |
| `extension/ui/renew.js` | Renew in the pages: the POs to renew (Active's *To renew*, Home), the action (a draft opened on Order), its menu entry, why it is suggested, and its suggestion postponed or hidden (*Remind me later*, *Hide*) |
| `extension/ui/receipt-batch.js` | Month-end receipts: several POs' receipts in one screen, one confirmation, entered and booked one at a time (`receive`), stopping at the first not booked |
| `extension/ui/receipt-lines.js` | A receipt's lines being entered: each quantity, its amount and PO Boost's check, nothing sent to Talentia |
| `extension/lib/receipt-plan.js` | A receipt before Talentia, without UI: the lines from Talentia's view, what is still expected on each when it can be told, the quantities typed and their check; a PO counted in units (one unit, one price) |
| `extension/lib/po-units.js` | Each PO's units, remembered, without UI: only what units need of its lines, forgotten once the PO leaves Talentia's lists |
| `extension/lib/po-rates.js` | Day rates entered for POs without days, without UI: kept strictly, forgotten once the PO leaves Talentia's lists; a PO in estimated days |
| `extension/lib/receipt-locks.js` | POs Talentia said were locked, without UI: kept a day from when it first said so, forgotten once a receipt page opens; which are due to be checked again |
| `extension/ui/receipt-lock.js` | A locked PO as lists (a mark explained on hover), PO pages and receipts (a banner) say it: since when, why, and whom to contact; on its page, **Check again** and when it was last found locked |
| `extension/ui/bulk.js` | Several POs at once: the bar of the ticked POs in Purchase orders and what it does to all of them (favorites, tags, managed by me, receipts not required, copies, export), each change undoable |
| `extension/lib/wizard.js` | Guided creation, without UI: the steps, which field is on which, where a draft opens, the start's search; guided or one page |
| `extension/views/new-po-start.js` | The new PO's start: from scratch, a draft, or what can be reused (templates, Talentia's POs, sends), found with one search; shared with the one-page form's *Start from…*; the latest purchase from a supplier (*Like last time*) |
| `extension/lib/stages.js` | Purchase orders by stage, without UI: each PO's stage and quick filters, the page's address (and those of earlier versions), the closed POs from the ledger, the columns each stage offers and shows, and those its export holds |
| `extension/ui/po-export.js` | Export of Purchase orders (the list, or the POs ticked): the columns shown or the user's own, ticked in order, kept per stage at once |
| `extension/ui/po-columns.js` | Purchase orders' columns: what each says of a PO, how it sorts and exports; the Columns dialog |
| `extension/lib/features.js` | The menu's pages and sections, the views (simplified, advanced) and the optional features, which ones show, the interface as a backup holds it; page addresses (`#orders?stage=approval&filter=you`) |
| `extension/ui/charts.js` | Charts as SVG and bars: columns by month, horizontal bars, a ring; with tooltips and a table for screen readers |
| `extension/ui/sort.js` | Sortable lists: a header per column that sorts one way then the other, kept for the browser tab |
| `extension/ui/welcome.js` | The first start's choice: the simplified or the advanced view, in the language chosen there |
| `extension/lib/talentia/receipt.js` | Entering a receipt (*Réception partielle*) in a window of its own, in one go once confirmed (`receive`): the date, Talentia's check of each line, the one write, its check on Talentia's list, the page always left otherwise |
| `extension/ui/receipt.js` | The receipt dialog: the figures, the date, each line with PO Boost's check, the confirmation, and the outcome (booked, refused by Talentia, or not confirmed) |
| `extension/lib/receipts.js` | The record of receipts entered with PO Boost, written before each booking, and of receipts cancelled, written before each cancellation |
| `extension/lib/receipt-history.js` | A PO's receipts, without UI: those PO Boost entered and each month's latest seen, the validated ones (assumed), Talentia's refusals kept, which one can be cancelled (the latest) |
| `extension/lib/po-notes.js` | The user's notes on POs, without UI: one per company and PO, kept as written (no invisible characters), the latest 2,000; how a list's mark shows one |
| `extension/ui/po-notes.js` | A PO's **Notes** tab: **My note** (write, edit, clear, unsaved text kept while the tab is open) beside the shared notes, and the mark of a PO with a note in the lists |
| `extension/lib/shared-notes.js` | Shared notes, without UI: Talentia's texts of a PO read (its dates, no author), whether one is the PO's, a note checked before it is sent (Talentia's limits) |
| `extension/ui/shared-notes.js` | **Shared notes** on a PO's page: Talentia's texts of it, added, changed and deleted for everyone after saying so |
| `extension/ui/day-rate.js` | **Count in days**: a PO's day rate entered, changed or removed, with what it gives in days |
| `extension/ui/receipt-history.js` | A PO's **Receipts** on its page: the list (from Talentia's *Révision*), its invoices with **Open in Yooz**, *Validated by finance*, *Invoiced* and *Refused by Talentia* grayed, **Cancel receipt** with its confirmation, lock and checks |
| `extension/lib/order-history.js` | A PO's history as Talentia's *Révision* lists it, without UI: its receipts and the invoices matched to them, checked; an invoice's Yooz link, checked |
| `extension/views/home.js` | Home: where the user's POs stand (counts opening their lists), one card per page, what is new (`lib/whats-new.js`) |
| `extension/views/settings.js` | Settings & help in seven tabs (General, Features, Lists, Receipts, Finance, Data & backups, Help): each setting with its default, each tab's **Back to defaults**, this month's receipt in one sentence |
| `extension/ui/whats-new.js` | What changed in each version, as Home and Settings & help → Help show it |
| `extension/views/analysis.js` | Spend analysis: the POs grouped and split as chosen, each group opening its POs |
| `extension/views/reports.js` | Reports: the report cards for the scope and period chosen, the finance pack |
| `extension/ui/exports.js` | Saving tables as Excel or CSV files, and the Export button (a menu of formats) |
| `extension/views/budgets.js` | Budgets: the user's budget lines against the POs, their editor, and the budgets VDoc showed |
| `extension/views/overview.js` | Finance overview: key figures, month by month, where the money is, by supplier and by another dimension, the POs to watch, what the figures cover |
| `extension/lib/talentia/http.js` | Transport: credentials, CSRF header, signed-out detection, timeouts; a file read never past 100 MB, any other answer never past 20 MB; writes never follow a redirect |
| `extension/lib/net-rules.js` | The network rules `background.js` installs: Origin and Referer on PO Boost's own XHR to Talentia's paths and VDoc's pages (GET) only; checked by the release |
| `extension/lib/talentia/parse.js` | Parsers for Talentia pages, widget payloads, `<ajax-response>` XML, `x-tswe-*` formats |
| `extension/lib/talentia/client.js` | Window session, access check, user context, function sessions |
| `extension/lib/talentia/portal.js` | Talentia portal: finds the Finance tile (read-only) |
| `extension/lib/vdoc/parse.js` | Parsers for VDoc's order list, task list, order pages and sign-in page |
| `extension/lib/vdoc/service.js` | VDoc approvals: GET only, redirects not followed, PO → document memory, the user's tasks, one read at a time; every budget, one PO page per cost centre, project and nature |
| `extension/lib/vdoc/connect.js` | Connecting to VDoc: its own sign-in (Microsoft) in a tab of the "PO Boost" group, closed once VDoc answers; brought forward when Microsoft asks something, said first otherwise |
| `extension/lib/talentia/session-mark.js` | Which Finance session this is: a digest of the session cookies the browser sends to Finance, never the cookies |
| `extension/lib/receipt-ledger.js` | Receipt pages open in Talentia, recorded until left (extension localStorage, written at once even as the page closes): each page's own, and those a dead tab left behind |
| `extension/lib/receipt-months.js` | Receipts month by month, without UI: the months marked not required, the record of receipts by month, finance's validation day, the day a month's receipts are due (the fiscal year's last month earlier), the time left and how pressing a receipt still due is (the user's days) |
| `extension/ui/receipt-months.js` | This month's receipt on a PO's page: its state, the months before one by one, not required or required again |
| `extension/lib/ledger.js` | What Talentia's lists said of each PO (its full list *Tous* included: received in full or closed, and when it was last read), kept once the PO leaves them, for the Finance pages |
| `extension/lib/reports.js` | Reports, without UI: each report as a table (columns typed: text, amount, date, share), the summary, a PO and its lines, the spend analysis as shown |
| `extension/lib/xlsx.js` | Excel workbooks (Office Open XML) from tables, without any library: inline text, number formats, header kept in view, filters, widths |
| `extension/lib/csv.js` | CSV from the same tables, in the reader's conventions, with formulas guarded (also behind spaces, invisible characters and quotes); its quoting is reused by Copy for Excel |
| `extension/lib/zip.js` | ZIP archives (for Excel files): CRC-32, deflated by the browser or stored; read (Talentia's attachments) with each entry never inflated past its size, 100 MB at most |
| `extension/lib/budgets.js` | Budgets, without UI: budget lines, what each has used and the alerts, what a PO about to be sent would do, VDoc's budgets as last seen, the backup part |
| `extension/lib/insights.js` | Finance figures from the ledger, without UI: periods, fiscal years and quarters, what each PO counts for, totals, groups, month by month, POs to watch, the spend analysis's table |
| `extension/lib/lifecycle.js` | PO lifecycle model, without UI: steps (created, submitted, approval levels, supplier e-mail, receipt), phase, who it waits for and next action, from Talentia, VDoc and the send record |
| `extension/ui/lifecycle.js` | Status cell (phase, progress bar, who, next action), PO Boost tag, timeline |
| `extension/ui/approval.js` | VDoc state of the orders page (chip, banner) and budget use |
| `extension/lib/pace.js` | Received against time, without UI: the period a PO covers (yours, its description's, its dates), the share received against the share of time gone, what it means |
| `extension/ui/attachments.js` | A PO's attachments in PO details: Talentia's list, adding files one batch at a time after a confirmation, names shown and saved without control or direction characters, each file's verdict from Talentia's list (added, not kept and why, already there, not checked); files not confirmed yet kept in this browser until checked |
| `extension/lib/money-mask.js` | Hide amounts, without UI: where a text holds a sum of money (English and French formats, compact ones, negatives, EUR), and the same text with ••• in its place |
| `extension/ui/money-mask.js` | Hide amounts on screen: the page watched while on, each amount given a blurred mark of its own (a chart's text whole), native tooltips' amounts read •••, kept in this browser |
| `extension/ui/tooltip.js` | The explanation shown when the pointer rests on a field's name (or Tab reaches the field) or on a PO's progress in a list |
| `extension/ui/pace.js` | PO details card (figures, bar with today's mark, amounts, meaning, period editor) and the small bars of lists and lines |
| `extension/lib/protect.js` | Backups protected by a password: encryption (AES-256-GCM, PBKDF2-SHA-256), strict reading of a protected file, decryption |
| `extension/lib/marks.js` | Favorites, tags and *Managed by me*, without UI: changes, filters, who is followed; backups by fingerprint (SHA-256 with a salt per file), strict reading, merging, matching POs Talentia shows later |
| `extension/ui/marks.js` | The star, tag chips, the tags row of PO details, *Managed by me* (its chip, switch and menu change), the **Show only** filters (the colleagues covered for: one button, or a menu of tick boxes) and the tags card of Settings |
| `extension/lib/backup.js` | Backups and shared templates: clean JSON export (templates without the parts left out), file names, strict reading of a whole file (a backup only from its protected file), import plan (nothing deleted or replaced, codes only, sent drafts never back) |
| `extension/ui/transfer.js` | Export dialogs (a backup, always with a password; templates, saying what the file holds), file chooser, unlock and import dialogs; writes an import in one go (`store.updateMany`) |
| `extension/lib/sign-in.js` | Talentia sign-in, in its tab: SSO → portal → Finance tile → Finance check; the tab brought forward when Microsoft asks something, guidance first when Finance does not open |
| `extension/lib/auth-tab.js` | Sign-in tabs: opened in the background in a collapsed "PO Boost" tab group next to PO Boost, shown, closed; telling a page waiting for the user from one passing the browser on |
| `extension/lib/talentia/engde.js` | PO screens: criteria, list, new-PO form, lookups, header, line operations, validation |
| `extension/lib/talentia/service.js` | Connection state, live lookups, saved line lists, guarded `submitPurchaseOrder` with journal |
| `extension/ui/components.js` | Dialogs (stacked: Escape closes the top one; a double click or a held Enter never answers one unread), `busyClick` (every async button runs once, with a spinner), menus, toasts |
| `extension/lib/model.js` | Draft model, validation, fingerprint and duplicate detection |
| `extension/lib/po-key.js` | A PO's key in what PO Boost keeps (`company|number`): built, checked and read in one place |
| `extension/lib/days.js` | Days and Paris time, without UI: a timestamp's day, Paris midnights and dates |
| `extension/views/*` | Screens (new PO, review & send, purchase orders by stage, templates, settings) |
| `dev/mock-talentia/server.mjs` | The test copy of Talentia (`extension/lib/demo/talentia.js`) as an HTTP server on this computer, for the tests; it can hold answers until a test lets them go (`hold`) |
| `dev/tests/helpers/e2e.mjs` | What the end-to-end tests share: the browser with PO Boost loaded (removed with its folder afterwards), local days and months |
| `dev/scripts/package.mjs` | The release archive: the files a release holds, its checks (exact network rules for two organizations, secrets and keys in text and PNG text chunks), a reproducible zip read back before it is kept |
| `dev/fixtures/` | The requests PO Boost must send, as the tests check them, and the answers only the tests read |


Icons are adapted from [Feather Icons](https://feathericons.com) (MIT); the release carries their licence in `extension/THIRD_PARTY_NOTICES.txt`.

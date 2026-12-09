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
| `extension/ui/full-list.js` | Talentia's full list (*Tous*) for the Finance pages: read when signed in and this tab's last read is older than 10 minutes (not while the tab is hidden), its status and what the figures cover; their status filter |
| `extension/lib/list-snapshot.js`, `extension/ui/last-lists.js` | Instant start (1.66): Talentia's lists as last read, by company (3 companies, 7 days), shown *as of* their time the moment PO Boost opens until the live lists replace them, never what a write starts from; whether the full list is due as PO Boost connects (never read, over 6 hours old, a PO left the usual lists); the lists read again when the tab shows after 10 minutes |
| `extension/lib/visibility.js` | Automatic work paused while PO Boost's tab is hidden (1.66): timers skip their turns, reads started by PO Boost wait, each once as the tab shows again |
| `extension/lib/freshness.js`, `extension/ui/freshness.js` | The top bar's data freshness chip (1.66): how old Talentia's lists, its full list and VDoc's state are, and a Refresh of each |
| `extension/ui/po-preload.js` | A PO's lines (and, approved, its receipts) read ahead while the pointer rests on its row (1.66): 300 ms, one at a time, 6 a minute, never during a write, never through a receipt page; kept for the tab (`TalentiaService.keepDetail`) |
| `extension/lib/prefs-memory.js` | The choices pages remember across sessions (1.66, `poBoost.prefs` in the extension's localStorage, the demo's in its page): kept small, forgotten by a page's **Reset filters** and by Delete all |
| `extension/lib/saved-views.js`, `extension/ui/saved-views.js` | Saved views of Purchase orders (1.66): the list's state under a name (20 at most), checked strictly; the **Views** menu, the dialog that renames, pins, moves and deletes them, the pinned ones in the menu and on Home |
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
| `extension/lib/features.js` | The menu's pages and sections (Purchasing, Monitoring, Finance), the views (simplified, advanced) and the optional features, which ones show, the interface as a backup holds it (the role and saved views too, 1.66); page addresses (`#orders?stage=approval&filter=you`) |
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
| `extension/views/home.js` | Home: what follows the user's role first (1.66): *To check again today*, where the user's POs stand (counts opening their lists), what they monitor (month-end receipts, approvals waiting longest, dormant commitments, budget alerts), pinned views; one card per page, what is new (`lib/whats-new.js`) |
| `extension/lib/home.js` | Home's monitoring cards (1.66), without UI: the month being closed across people, the approvals waiting longest, the dormant commitments, from what Home already has |
| `extension/lib/roles.js` | The user's role (1.66): *I create and receive* (the default), *I monitor* or *Both*: what Home shows first |
| `extension/views/team.js` | Team (1.66, menu *Monitoring*): Month-end (per owner and department: to do, done, not required, missing, late, progress, left), Approvals (by the approver VDoc names, oldest first), Calendar; chasing, a person's summary, export and print |
| `extension/lib/team.js` | Monitoring, without UI: the month being closed person by person (each PO under its owner) and department by department, the approvals by approver, each active PO's receipt months (24 at most) |
| `extension/ui/receipt-calendar.js` | The receipt calendar: each active PO's months (received, not required, missing, this month to do, not started, after its period, not known), by person on Team, one row on a PO's page, exported as month-end evidence |
| `extension/views/person.js` | A person's one-page summary for a 1:1 (1.66, `#person?login=…`): their open POs, receipts due, approvals waiting for them, the user's follow-ups and notes; printed |
| `extension/lib/chase.js`, `extension/ui/chase.js` | Chase messages (1.66): *Ask to receive* / *Ask to approve*, one editable message per owner or approver, what they include ticked (remembered), copied for Teams or opened as an e-mail draft (`mailto:`, no recipient, copied first when too long); each PO's chase recorded |
| `extension/lib/followups.js`, `extension/ui/followups.js` | Follow-ups (1.66): each PO's chases and next check (2,000 POs, 20 chases each, forgotten 90 days after the PO left the open lists), in backups unless left out; a PO's **Follow-up** tab and Home's *To check again today* |
| `extension/lib/owner.js` | PO owners (1.66), without UI: the owner text written in Talentia (French and English) and its HMAC-SHA256 signature (a key in the code: detects hand edits, not forgeries), reading and verifying owner texts, the newest verified one winning; *Mine* by owner; owners kept in this browser only (in backups) and those read from Talentia (a cache, 400 days); the background scan's queue |
| `extension/lib/talentia/owners.js` | Owners in Talentia (1.66): written and removed through the shared notes' paths (one change per PO across tabs, read before and after), kept in this browser when Talentia cannot hold one; the background scan of owner texts (one PO at a time in an `ENRDE` window, 40 per connection) |
| `extension/ui/owner.js`, `extension/ui/person-picker.js` | A PO's owner on its page, the dialog that sets it for one PO or several (a searchable list of people with the keyboard, **Load more**, a code typed in), **Remove owner**, **Clean up**; the Owner column's cell |
| `extension/lib/people.js`, `extension/ui/people.js` | Colleagues' names (1.66): login → *First LAST* from Talentia's users, a PO's view, the user lookup or VDoc (the first winning), 20,000 at most, a year; when to read the users again (a day; a refusal, a week); shown with the login on hover; never in backups, forgotten when the organization changes |
| `extension/lib/talentia/users.js` | Talentia's list of users (`USERS`, 1.66), else the criteria pages' user lookup: only the login and the name of each kept, the rest dropped once read; a refusal told apart from an error |
| `extension/lib/badge.js`, `extension/ui/icon-badge.js` | PO Boost's toolbar icon and the month-end reminder (1.66): the receipts due and POs waiting for the user, counted by the app as Home counts them and kept in this browser (`badgeState`, never in the demo); what the icon shows (orange near the deadline, *as of* after a day, nothing after 3) and when the reminder comes |
| `extension/background.js` | The service worker: the network rules (`lib/net-rules.js`), opening PO Boost, the icon's counts and the reminder (`alarms`, `notifications`, 1.66), the local copy's amber icon and tooltip |
| `extension/lib/install.js`, `extension/ui/install-mark.js`, `extension/icons/dev/` | A local copy (1.66: loaded unpacked, `installType` *development*): the amber icons with *DEV*, *PO Boost (local)* in the tooltip, the tab's icon, the logo and the **Local** tag |
| `extension/views/settings.js` | Settings & help in seven tabs (General, Features, Lists, Receipts, Finance, Data & backups, Help): each setting with its default, each tab's **Back to defaults**, this month's receipt in one sentence |
| `extension/ui/whats-new.js` | What changed in each version, as Home and Settings & help → Help show it |
| `extension/views/analysis.js` | Spend analysis: the POs grouped and split as chosen, each group opening its POs |
| `extension/views/reports.js` | Reports: the report cards for the scope and period chosen (each opening its POs), the finance pack, the month-end closing pack (1.66) |
| `extension/ui/exports.js` | Saving tables as Excel or CSV files, and the Export button (a menu of formats) |
| `extension/views/budgets.js` | Budgets: the user's budget lines against the POs, their editor, and the budgets VDoc showed |
| `extension/views/overview.js` | Finance overview: key figures, month by month, where the money is, by supplier and by another dimension, the POs to watch, what the figures cover; (1.66) the comparison with last year, lead times, dormant commitments, each department's year-end forecast, every figure opening its POs |
| `extension/ui/period-picker.js` | The Finance pages' period (1.66): the presets, or a month, a fiscal quarter or custom days |
| `extension/ui/po-drill.js` | The POs behind a figure (1.66): a dialog to search, sort, open and export them, with their count and total |
| `extension/lib/entities.js` | Suppliers and departments (1.66), without UI: a supplier's POs across years and its typical delays; each department's scorecard (ordered, received against time within 10 points, this month's receipts, approvals waiting, dormant, budget lines) |
| `extension/views/supplier.js` | A supplier's page (1.66, `#supplier?code=…`): key figures, totals per fiscal year, open and ended POs, typical delays, departments ordering; works signed out from the ledger |
| `extension/views/departments.js` | Department scorecards and a department's page (1.66): each figure opening its POs; top suppliers, people (owners), POs |
| `extension/ui/entity-link.js`, `extension/ui/entity-drill.js`, `extension/ui/entity-parts.js` | Links to a supplier's or a department's page from any name; opening a PO from those pages and drill-downs; what those pages share (Mine / Everyone's, key figures, PO tables) |
| `extension/lib/closing.js` | The month-end closing pack (1.66), without UI: receipts booked and missing in a month (as PO Boost saw), POs approved and closed in it, received not invoiced, dormant commitments, accruals by cost centre and by PO |
| `extension/lib/talentia/http.js` | Transport: credentials, CSRF header, signed-out detection, timeouts; a file read never past 100 MB, any other answer never past 20 MB; writes never follow a redirect |
| `extension/lib/net-rules.js` | The network rules `background.js` installs: Origin and Referer on PO Boost's own XHR to Talentia's paths and VDoc's pages (GET) only; checked by the release |
| `extension/lib/talentia/parse.js` | Parsers for Talentia pages, widget payloads, `<ajax-response>` XML, `x-tswe-*` formats |
| `extension/lib/talentia/client.js` | Window session, access check, user context, function sessions: only `ENGDE`, `ENRDE` and `USERS` open (1.66, `OPENABLE_FUNCTIONS`, checked by the release) |
| `extension/lib/talentia/portal.js` | Talentia portal: finds the Finance tile (read-only) |
| `extension/lib/vdoc/parse.js` | Parsers for VDoc's order list, task list, order pages and sign-in page |
| `extension/lib/vdoc/service.js` | VDoc approvals: GET only, redirects not followed, PO → document memory, the user's tasks, one read at a time; every budget, one PO page per cost centre, project and nature |
| `extension/lib/vdoc/connect.js` | Connecting to VDoc: its own sign-in (Microsoft) in a tab of the "PO Boost" group, closed once VDoc answers; brought forward when Microsoft asks something, said first otherwise |
| `extension/lib/talentia/session-mark.js` | Which Finance session this is: a digest of the session cookies the browser sends to Finance, never the cookies |
| `extension/lib/receipt-ledger.js` | Receipt pages open in Talentia, recorded until left (extension localStorage, written at once even as the page closes): each page's own, and those a dead tab left behind |
| `extension/lib/receipt-months.js` | Receipts month by month, without UI: the months marked not required, the record of receipts by month, finance's validation day, the day a month's receipts are due (the fiscal year's last month earlier), the time left and how pressing a receipt still due is (the user's days) |
| `extension/ui/receipt-months.js` | This month's receipt on a PO's page: its state, the months before one by one, not required or required again |
| `extension/lib/ledger.js` | What Talentia's lists said of each PO (its full list *Tous* included: received in full or closed, and when it was last read, `full`), kept once the PO leaves them, for the Finance pages; the first receipt PO Boost saw (`firstReceipt`, 1.66) |
| `extension/lib/store.js` | `chrome.storage.local`: every key and its retention, cross-tab locks, Delete all; the ledger in 64 buckets and a meta key (1.66: a change writes only the buckets it touches; the single key of earlier versions moved at the first write) |
| `extension/lib/reports.js` | Reports, without UI: each report as a table (columns typed: text, amount, date, share), the summary, a PO and its lines, the spend analysis as shown |
| `extension/lib/xlsx.js` | Excel workbooks (Office Open XML) from tables, without any library: inline text, number formats, header kept in view, filters, widths |
| `extension/lib/csv.js` | CSV from the same tables, in the reader's conventions, with formulas guarded (also behind spaces, invisible characters and quotes); its quoting is reused by Copy for Excel |
| `extension/lib/zip.js` | ZIP archives (for Excel files): CRC-32, deflated by the browser or stored; read (Talentia's attachments) with each entry never inflated past its size, 100 MB at most |
| `extension/lib/budgets.js` | Budgets, without UI: budget lines, what each has used and the alerts, what a PO about to be sent would do, VDoc's budgets as last seen, the backup part; (1.66) each line's and each department's year-end forecast at the current pace, at risk from the alert level |
| `extension/lib/insights.js` | Finance figures from the ledger, without UI: periods (1.66: a month, a quarter, custom days too), fiscal years and quarters, what each PO counts for, totals, groups, month by month, POs to watch, the spend analysis's table; (1.66) the same span a year before, lead times, dormant commitments |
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
| `extension/lib/backup.js` | Backups and shared templates: clean JSON export (templates without the parts left out), file names, strict reading of a whole file (a backup only from its protected file), import plan (nothing deleted or replaced, codes only, sent drafts never back); follow-ups and owners kept in this browser (1.66) |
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
| `dev/scripts/package.mjs` | The release archive: the files a release holds, its checks (the permissions, exact network rules for two organizations, the Talentia functions opened, secrets and keys in text and PNG text chunks), a reproducible zip read back before it is kept |
| `dev/fixtures/` | The requests PO Boost must send, as the tests check them, and the answers only the tests read |


Icons are adapted from [Feather Icons](https://feathericons.com) (MIT); the release carries their licence in `extension/THIRD_PARTY_NOTICES.txt`.

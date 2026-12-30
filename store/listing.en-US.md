# PO Boost Store Listing (en-US)

## Identity

- Product name: `PO Boost`
- Category: `Productivity`
- Language: `English (United States)` (French listing: `listing.fr-FR.md`)
- Listing: `https://microsoftedge.microsoft.com/addons/detail/dpganijiingbehknahhmijpklbanpmaj` (extension id `dpganijiingbehknahhmijpklbanpmaj`, which the README gives so that users can tell this build from a copy)
- Website: `https://github.com/RobinMJD/po-boost`
- Support URL: `https://github.com/RobinMJD/po-boost/issues`
- Privacy policy: `https://github.com/RobinMJD/po-boost/blob/main/PRIVACY.md`
- Pricing: Free
- Visibility: Hidden (installed from its listing link)
- Markets: All available markets
- Mature content: No

## Short Description

From `extension/_locales/en_US/messages.json` (`description`); the store shows it as is.

Create and receive Talentia purchase orders in a few clicks, with live checks, duplicate protection and approval tracking.

## Full Description

PO Boost creates, follows and receives your Talentia Finance purchase orders from clean, full-page screens, through your own Talentia session.

- Talentia's lists while you type: suppliers, departments, natures, categories, items and units. Every code is checked with Talentia before anything is sent, and you confirm what is sent.
- Drafts saved as you type. Start from a template, from a purchase order you sent, or from any of your purchase orders in Talentia.
- Duplicate protection: a possible duplicate is shown before sending, and a send interrupted halfway is never repeated blindly.
- Each purchase order followed from creation to receipt: its status, every approval level and who it waits for (from VDoc), your next action, and how much is received against the time gone. Its page keeps its number, star, tags and a refresh that reads it again from Talentia in one top bar; when your organization's service offers it, the page also shows what that service validated and received for that purchase order.
- Send an approved purchase order to its supplier: PO Boost opens VDoc's e-mail, you choose the contact and can change the text, confirm, and VDoc sends it. PO Boost makes one attempt per confirmation, never retries by itself, then reads VDoc and says it is sent only when VDoc shows it.
- Receipts: enter what was received, line by line, or this month's receipts of all your purchase orders in one screen. PO Boost checks the quantities first, books each receipt once, then checks it on Talentia's list.
- Finance pages for any period: where the money stands against last year, spend analysis, lead times, dormant commitments, year-end forecasts, supplier pages, department scorecards, your budget lines, created or imported from your yearly budget file, with the purchase orders linked to each and what is left once received, and the reports finance asks for, including a month-end closing pack, as Excel or CSV. Every figure opens the purchase orders behind it.
- Team monitoring: the month's receipts person by person, approvals by approver, a receipt calendar, ready messages asking to receive or approve (to copy into Teams or open as an e-mail draft), follow-ups and a one-page summary per person.
- Owners: say whose a purchase order really is, once for everyone, as a signed text of the purchase order in Talentia; colleagues shown by name.
- Attributes: type of purchase, period covered, team, project and more, set on one or many purchase orders and shared in Talentia; sort, filter, group and export by them.
- Linked purchase orders: chain a purchase order to the ones that renew or replace it (one to several, several to one), written on both in Talentia, and offered when you renew one.
- Every company your Talentia account may use, in every list, figure and export, with filters that take one, several or all of them; purchase orders in another currency show their own amount.
- Close a purchase order (Talentia's "Solder"), with every check first: held back while an invoice is missing (closed anyway only after a stronger confirmation), and a clear confirmation of what cannot be undone.
- Receive everything left at once, like any receipt; or lock a purchase order after a receipt to release the rest of its budget, confirmed plainly as it can't be undone.
- Exports with each purchase order's lines (quantities, rates, received, left, budget codes), and an optional exchange with your organization's own service (receipt plans in, days received out, no amounts): as files, or through the service's own site once you allow PO Boost there, with your session: one click on a person's or a purchase order's page offers their validated days, each receipt checked and confirmed by you.
- Fast and complete: the last lists show the moment PO Boost opens, active purchase orders are read first, long lists stay quick, and Talentia's full list is read company by company to its end, never cut without saying so.
- Quick search, saved views, renewals, covering for a colleague, favorites and tags, attachments, notes (your own, and shared ones kept in Talentia), counts on the toolbar icon and an optional month-end reminder, encrypted backups and shared templates, and an optional sync of your settings and own work between your computers, through your browser's own sync (and, if your organization allows it, of its settings link and key, on a work account in Microsoft Edge).
- A Guide inside: everything about purchase orders, step by step, with diagrams, search and a print view; purchase orders received automatically on their invoice are said so and never counted among the receipts to do.
- English and French.

At first start, PO Boost is set up for your organization: from the configuration link (or settings file) your organization provides, by typing in its Talentia (and VDoc) addresses, or as a demo with made-up data. Your browser then asks to let PO Boost reach those addresses, and no others.

PO Boost needs a Talentia Finance account. It has no server of its own: what it keeps stays in your browser, and it talks only to your organization's Talentia and VDoc, and to the services your organization's settings name once you allow PO Boost on their sites. No analytics, no tracking, no advertising. PO Boost is an independent project, not affiliated with Talentia Software.

## Single Purpose

PO Boost creates, follows and receives the user's purchase orders in their organization's Talentia Finance: it fills, checks and sends a purchase order and books its receipts through the user's own Talentia session, after the user confirmed each write (a purchase order, a receipt, a cancellation, a close, a file, a shared note, an owner, a link between purchase orders, the e-mail of an approved purchase order to its supplier, sent by VDoc), and shows each order's progress from Talentia and its approvals from VDoc. Optionally, it exchanges that purchase-order work (receipt plans, receipt results and purchase-order snapshots in days) with a service the organization's settings name, through that service's own site, for the same single purpose.

## Permission Justifications

| Permission | Justification |
| --- | --- |
| `storage` | Keeps, in this browser only, the organization settings, the user's drafts, templates, the purchase orders sent with PO Boost (to prevent duplicates), the receipts entered, notes, follow-ups, favorites, tags, colleagues' names and preferences. Only if the user (or the organization's settings) turns on sync between their computers (off by default, Settings & help > Data & backups), a compressed copy of their own settings and work (never anything Talentia or VDoc holds, nor a session) is also kept in the browser's own sync (`chrome.storage.sync`), which the browser brings to the user's other computers signed in to the same browser profile; if the user or those settings also choose it, on an approved work account only, the organization settings' link and key go with it. |
| `unlimitedStorage` | Lets what PO Boost keeps in this browser grow past the 10 MB an extension is otherwise given: the record of what Talentia's lists said of the user's purchase orders alone reaches about 7 MB at its limit of 12,000 (users of several companies), and past 10 MB nothing more could be saved, not even a purchase order being sent. The data stays in this browser; the permission gives access to nothing else. |
| `declarativeNetRequestWithHostAccess` | Sets the Origin and Referer headers of PO Boost's own requests to the organization's Talentia (paths `/talentiafinance/` and `/talentiaAdmin/`) and VDoc (`/vdoc/`: reading its pages, and posting its own form, to `/vdoc/navigation` only, for the order list and the supplier e-mail), so that these servers accept them as they accept their own pages. The rules apply only to the extension's own requests: no web page's request is changed. |
| `cookies` | Reads, in the browser, the session cookies the browser already sends to Talentia Finance, only to compute a one-way digest of them (SHA-256): a receipt PO Boost opens locks the purchase order until it is left in the same Talentia session, and the digest tells, after a crash, whether the session is still that one. The cookies are never kept, changed or sent anywhere. |
| `tabGroups` | Puts the tabs PO Boost opens to sign the user in to Talentia or VDoc into a collapsed group named "PO Boost", in the background. PO Boost names and folds only its own group. |
| `alarms` | Keeps the counts on PO Boost's toolbar icon (the user's receipts due and purchase orders waiting for them, counted in the browser) current when they may change: a new day, counts growing old. Only if the user turns the month-end reminder on (off by default), it also wakes PO Boost once a day at the time the user chose. Only if the user turns sync between computers on (off by default), it syncs once a day through the browser's own sync. With a configuration link, it reads that link's settings file again every 6 hours. Nothing is sent anywhere else. |
| `notifications` (optional permission) | Asked for only when the user turns the reminder on, and given back when it is turned off. Shows the optional month-end reminder (off by default, Settings & help > Receipts): one notification a day at most, from 1 to 5 days before the receipts deadline, built from the counts already in the browser; clicking it opens PO Boost on the receipts due. Never in the demo; nothing is sent anywhere. |
| `identity`, `identity.email` (optional permissions) | Asked for only, at a click, when the organization's settings limit sync to its work accounts, or the user syncs the settings' link and key. PO Boost calls only `chrome.identity.getProfileUserInfo`, to check that the browser profile uses a work account of an approved Microsoft Entra tenant: the address stays in the browser, only its domain is sent to `login.microsoftonline.com` (public sign-in metadata) to find its tenant. No sign-in token is asked, no Microsoft or Google data read. |
| `scripting` | Registers PO Boost's own page script (`service/page.js`, in the package) on the site of a service named in the organization's settings, only once the user allowed PO Boost on that site (optional host access below), only for that origin and its top frame, in an isolated world; unregistered when the service or its access is removed. The script relays the service page's offers (a button such as "Send to PO Boost") to PO Boost and makes the same-origin requests PO Boost asks for with the user's session there (a receipt plan, the results the user confirmed, a snapshot the user confirmed). It never reads the page's content, forms, cookies or storage, and never calls another site. No script runs on any other site; no static content script. |
| Optional host access `https://*/*` | No website is reachable until the user grants it. At setup, PO Boost asks for exactly the Talentia Finance and VDoc addresses of the organization settings the user confirmed, and the address of the configuration link the user added, kept while that link is in use to read the settings again and let go once it is replaced or removed. For a service named in the settings, it asks for that service's address only when the user clicks "Allow PO Boost on …" (it can be declined, and "Disconnect" lets it go). Talentia and services run on each organization's own addresses, so no fixed host can be declared. |

**Remote code:** No. All of PO Boost's code is in the package; its security policy runs scripts from the package only.

## Privacy Disclosure

PO Boost handles, and sends only to the organization's Talentia and VDoc for its single purpose: the user's name and login as Talentia shows them, colleagues' logins and names (from Talentia's list of users when the account may open it, or from purchase order pages and VDoc; nothing else of them), the owner of a purchase order (codes and names) and its attributes (such as its period, team or project), written as texts of the purchase order in Talentia when the user asks, approvers' names and comments as VDoc shows them (personally identifiable information); purchase orders and their receipts: suppliers, amounts, budget use (company financial data, not the user's own finances); what Talentia's and VDoc's pages show about the user's purchase orders (website content). When the user sends a purchase order to its supplier, the supplier contacts VDoc lists (names and e-mail addresses) and the e-mail's subject, message and attachment names (website content, personal communications): read from VDoc and posted back to VDoc only, which sends the e-mail; an unsent draft is kept for the browser session and the last contact used per supplier in the browser. Files the user exports (lists, lines, reports, the file for the organization's own service: days only, no amounts or names) are saved on the user's computer only. With a service the organization's settings name and the user allowed on its site, PO Boost reads what that service offers (a receipt plan, its options, the user's name as the service shows it) and sends it, only after the user confirms each time, receipt results and purchase-order snapshots in days only (purchase order and line references, Talentia logins; no amounts, no names), through the user's own session on that site; never the user's Talentia session. Only if the user turns on sync between their computers (off by default), the user's own settings and work kept in the browser (preferences, their own notes, follow-ups, favorites and tags, templates, drafts not sent, budget lines, attributes they added, organization settings they added; these can hold colleagues' logins and suppliers' codes) are also stored in the browser's own sync, with the user's browser account, for their other computers: never sent to the developer or anyone else, never anything Talentia or VDoc holds. Only for sync limited to work accounts, or of the settings' link and key, PO Boost reads, with the optional permission, the browser profile's account ID and e-mail address and sends only the address's domain to Microsoft to find its tenant. It never sees a password, and keeps only a one-way digest of Talentia's session cookies (authentication information). No other personal communications; no location, web history, user activity or health data. Nothing is sold or transferred; no use unrelated to the single purpose; no use to determine creditworthiness.

## Certification Notes

Use the text in [certification-notes.txt](certification-notes.txt) for Partner Center's **Notes for certification**. Reviewers test with the built-in demo (made-up data, nothing sent anywhere): a Talentia Finance account cannot be provided. Connected services (1.75) need an organization's own service: none can be provided either; the rest is testable in the demo.

## Assets

- Store logo: `assets/logo-300.png` (300 × 300); store icon: `assets/icon-128.png`
- Screenshots (1280 × 800, `assets/en/`, French in `assets/fr/`): 1 purchase orders by stage; 2 a purchase order's page; 3 receiving the month's purchase orders; 4 a new purchase order; 5 the finance overview; 6 Home
- Small promotional tile: `assets/en/promo-440x280.png` (440 × 280); large promotional tile: `assets/en/promo-1400x560.png` (1400 × 560); French ones in `assets/fr/`

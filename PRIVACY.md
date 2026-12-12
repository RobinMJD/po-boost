# PO Boost Privacy Policy

Effective date: December 11, 2026

PO Boost is a browser extension that creates, follows and receives purchase orders in Talentia Finance, through the user's own Talentia session. It has no server of its own.

## Data Processed By The Extension

PO Boost may process the following data in your browser profile:

- The organization settings you load or type in: Talentia Finance's address and sign-in name, VDoc's address and the names of its purchase order application, and optional starter lists of categories, items and units.
- The purchase orders you prepare and send: supplier, description, amounts, analytic codes, notes, and the files you attach.
- The receipts you enter or cancel: quantities, amounts and dates, and Talentia's words when it refuses a cancellation; the day rates you enter to count a purchase order in days.
- Your own notes on purchase orders, and the shared notes on them (Talentia's texts of a purchase order), which PO Boost shows, and adds, changes or deletes in Talentia when you ask.
- What Talentia and VDoc show about your purchase orders, and about your colleagues' purchase orders that Talentia's lists show you (received in full and closed ones included): statuses, receipts, invoiced amounts, invoice numbers and their links to Yooz, who created each and who last received it, approval steps, approvers' names and comments, and budget use.
- Your name and login as Talentia shows them, and your colleagues' names: from Talentia's list of users when your account may open it, otherwise from the purchase order pages you open, Talentia's user lookup or VDoc. Of each colleague, only their login and name are kept, never an e-mail address, a right or anything else.
- The companies Talentia lets you use (1.71): their codes and names as Talentia's criteria page offers them, and those you chose to list (with the interface, in backups).
- The purchase orders linked to one another (1.70): their numbers and companies, who linked them and when, written as a text of each in Talentia, or kept in this browser until Talentia can hold it.
- The owner of a purchase order: the owner's and the setter's Talentia codes and names, and the day. When you set one, PO Boost writes it, signed, as a text of the purchase order in Talentia, which everyone who opens it there reads, or keeps it in your browser only; it also reads by itself, in the background, the owners other PO Boost users wrote there (one purchase order at a time, 40 per connection at most).
- Your follow-ups: whom you asked to receive or approve which purchase orders, when, and the day to check again. The chase messages PO Boost prepares are copied or opened as an e-mail draft by you; PO Boost sends none.
- How many of your receipts are due and purchase orders wait for you, for the toolbar icon and the optional reminder.
- A one-way digest (SHA-256) of the session cookies your browser sends to Talentia Finance, never the cookies themselves.
- With a companion service in your organization settings (1.69): its name, address and settings; the receipt plan file you import (purchase order and line references, quantities in days, months or deliverables, the companion's references for people and, when the settings allow it, their names), kept until its month's receipts are due; and the snapshot file you export (your scope's purchase orders, lines and receipts in days, with Talentia logins, never amounts or names), made in your browser and saved where it saves downloads.

## How Data Is Used

PO Boost uses this data only to:

- Fill in, check and send your purchase orders, and enter and check their receipts, after you confirm each write (a purchase order, a receipt, a cancellation, a file, a shared note, an owner). A few reads change Talentia's state as its own pages do, without asking, and save nothing (checking whether a locked purchase order still is, for instance, opens its receipt page and leaves it at once; reading a purchase order's notes or owner opens its view): the [security notes](SECURITY.md#design) list them.
- Show each purchase order's progress from Talentia and its approvals from VDoc, whose it is, and your colleagues by name, and summarize them on its finance and team pages and reports.
- Show your counts on PO Boost's toolbar icon and, if you turn it on, remind you before the month-end receipts deadline.
- Keep your drafts, templates, sent purchase orders (to prevent duplicates), receipts entered, notes, follow-ups, favorites, tags, periods, recently used values and preferences.
- Tell, after a crash, whether a receipt page it opened is still in the same Talentia session, so that it can be left (the cookie digest).

## Data Storage

Everything PO Boost keeps stays in your browser's storage for PO Boost. Each item is kept only as long as it is useful; the [user guide](docs/user-guide.md#what-po-boost-keeps-and-for-how-long) lists how long. The demo keeps what you do in it in its tab only, apart from your own data; only its settings (language, view, features shown, list preferences and the like) are kept for the browser session, until the browser closes or you delete all PO Boost data. Nothing of it is sent anywhere.

What PO Boost reads of Talentia and VDoc (purchase orders, owners, colleagues' names) is never in a backup; your follow-ups (unless you leave them out) and the owners you keep in your browser only are, colleagues there by their login only. A backup you export is encrypted with a password you choose (AES-256-GCM), which PO Boost never keeps. A templates file or an organization settings file you export is not encrypted: the templates export says what it holds and lets you leave out prices, references and notes; the settings file holds only addresses, names and starter lists.

## Data Sharing

- PO Boost sends data only to the Talentia Finance and VDoc addresses in your organization settings, through your own session, when you use the feature concerned.
- When you load organization settings from a link, PO Boost reads that one file, with your session on that site, without following a redirect, and never from a page of Talentia's or VDoc's applications; your browser asks you first.
- *Run diagnostics* (*Settings & help → Help*) shows its checks on screen only. **Copy report** puts a report for support on your clipboard, only when you click it, for you to give to whom you choose; PO Boost sends it nowhere. It says how each check went (outcome, time, counts, an error's kind and status), Talentia's product version, your browser's and PO Boost's versions, PO Boost's recent requests by name (never their address), the times of the recent connections and whether Finance's session changed at each, and whether Talentia and VDoc are on Talentia's cloud: no address, name, code, number or text of Talentia's.
- An owner you save in Talentia is a text of the purchase order: everyone who can open the purchase order in Talentia reads it. So are linked purchase orders (1.70): their numbers, who linked them (code and name) and the day, written on each purchase order linked.
- A chase message goes only where you paste or send it: its e-mail draft opens in your e-mail program without a recipient.
- An invoice's Yooz page opens in a new tab only when you ask, as a link would.
- PO Boost never contacts a companion service named in your settings: you import its receipt plan and give it the snapshot file yourself.
- PO Boost has no server of its own: the developer receives none of your data. No analytics, no tracking, no advertising. Nothing is sold, rented or transferred to third parties.

## Permissions

- `storage`: keeps the data above in your browser.
- `unlimitedStorage`: lets that data grow past the 10 MB the browser otherwise gives an extension (what Talentia's lists said of your purchase orders alone can reach about 3 MB), past which PO Boost could save nothing more, not even a purchase order being sent. It still stays in your browser, and gives no access to anything.
- `declarativeNetRequestWithHostAccess`: sets the Origin and Referer headers of PO Boost's own requests to Talentia and VDoc, so that they accept them as they accept their own pages. No web page's request is changed.
- `cookies`: reads, in the browser, Talentia Finance's session cookies only to compute the one-way digest above.
- `tabGroups`: puts the sign-in tabs PO Boost opens into a collapsed "PO Boost" group, in the background.
- `alarms`: refreshes the counts on PO Boost's toolbar icon when they may change (a new day, counts growing old) and, only if you turn the reminder on, wakes PO Boost once a day at the time you chose.
- `notifications` (optional): asked for only when you turn that reminder on, and given back when you turn it off; it shows the reminder, built from the counts already in your browser; never in the demo. Nothing is sent anywhere.
- Optional access to websites (`https://*/*`): asked, address by address, only for the Talentia and VDoc addresses of your organization settings, and for a settings file's address while it is read. PO Boost has access to no website until you grant it.

## Sign-In

PO Boost never sees your passwords. To sign you in, it opens Talentia's or VDoc's own sign-in in a background tab of a "PO Boost" tab group, and brings you there only when the sign-in asks you something. Of your other tabs, it only notices when a Talentia or VDoc page finishes loading in one.

## User Control

- *Settings & help → General* shows the organization settings in use, exports them, and changes them.
- *Settings & help → Receipts* turns the counts on PO Boost's icon (on by default) and the reminder (off by default) on or off.
- *Settings & help → Data & backups → Delete all PO Boost data* deletes everything PO Boost keeps, what the demo kept for the browser session included. Removing the extension deletes it too.
- *Settings & help → Help → Run diagnostics → Copy report* copies the report above only when you click it, and only to your clipboard.
- Your browser's extension settings show, and can remove, the websites PO Boost may reach.

## Changes

A change to this policy is published here with its date.

## Contact

For issues or questions, use the PO Boost GitHub repository:

https://github.com/RobinMJD/po-boost

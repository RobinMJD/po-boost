# PO Boost

**Create, follow and receive Talentia Finance purchase orders from clean, full-page screens.**

PO Boost is a Microsoft Edge extension for people who buy through Talentia Finance. It works through your own Talentia session and Talentia's own pages, with checks and shortcuts around them: the same work, just faster and nicer.

Current version: **v1.101.0**

![PO Boost's purchase orders, by stage](store/assets/en/1-purchase-orders.png)

## What PO Boost Does

- **New purchase orders, guided or on one page.** Talentia's own lists while you type (suppliers, departments, natures, categories, items, units), every code checked with Talentia before anything is sent, and drafts saved as you go. Start from a template, a purchase order you sent, or any of yours in Talentia.
- **Duplicate protection.** A possible duplicate is shown before sending, and a send interrupted halfway is never repeated blindly.
- **Each purchase order followed to the end.** Its status in one line, every approval level and who it waits for (from VDoc), your next action, and what is received against the time gone.
- **The e-mail to the supplier.** Once a PO is approved, PO Boost opens VDoc's e-mail: choose the contact, change the text if you like, confirm, and VDoc sends it: one attempt per confirmation, never retried by itself. *Open in VDoc* stays available.
- **Receipts.** Enter what was received line by line, or this month's receipts of all your purchase orders in one screen. PO Boost checks the quantities first, books each receipt once, then checks it on Talentia's list. The latest receipt can be canceled while finance has not validated its month. A purchase order can be closed (Talentia's *Solder*) once every invoice is booked: PO Boost holds it back while one is missing (unless you close it anyway, after a stronger confirmation naming what is not invoiced), and asks for a clear confirmation. Everything left can be received at once (Talentia's *Réception totale*, canceled like any receipt), and a PO can be locked after a receipt to release the rest of its budget (Talentia's *Réception avec blocage*: optional, confirmed in red, as it can't be undone).
- **Every purchase order, closed ones too.** Talentia's full list (*Tous*): purchase orders received in full or closed, however old, with quick filters and a period. The last lists show the moment PO Boost opens, and active purchase orders are read first.
- **Finance pages.** Where the money stands against last year, spend analysis, lead times, dormant commitments, year-end forecasts, supplier pages and department scorecards, your budget lines (created or imported from your yearly budget, with the purchase orders linked to each and what is left once received), and the reports finance asks for (a month-end closing pack too), as Excel or CSV, counting every purchase order Talentia lists you, for any period. Every figure opens the purchase orders behind it.
- **Team monitoring.** The month's receipts person by person, approvals by approver, a receipt calendar, ready messages asking to receive or approve (for Teams or an e-mail), follow-ups, and a one-page summary per person.
- **Owners.** Whose a purchase order really is, set once for everyone as a signed text of the purchase order in Talentia; colleagues shown by name.
- **Attributes.** Type of purchase, period covered, team, project and whatever else you need to know about a purchase order, set on one or many at once and kept in its texts in Talentia for everyone. Lists sort, filter, group and export by them.
- **Notes.** Your own follow-up on a purchase order, kept in this browser, and shared notes kept in Talentia for everyone who opens it, each clearly said for whom.
- **Everyday shortcuts.** Quick search (Ctrl+K), saved views, renewing a purchase order for its next period, covering for a colleague, favorites and tags, attachments, counts on the toolbar icon and an optional month-end reminder, encrypted backups and shared templates.
- **A Guide inside.** Everything about purchase orders, step by step, with diagrams: from choosing what to buy to creating a PO, its approval, the monthly receipts, a lock, invoices, how it ends, timings and who does what; searchable, printable, a **?** beside screens, and your organization's days from its settings.
- **English and French.**

## See It In Action

| A purchase order's page | This month's receipts in one screen |
| --- | --- |
| [![A purchase order with its progress, receipts, lines, notes and files](store/assets/en/2-po-page.png)](store/assets/en/2-po-page.png) | [![Receiving the month's purchase orders](store/assets/en/3-receive-this-month.png)](store/assets/en/3-receive-this-month.png) |
| Progress, receipts with their invoices, lines, notes and files, in tabs. | Every purchase order due this month, checked, then booked one at a time. |

| A new purchase order | The finance overview |
| --- | --- |
| [![Creating a purchase order step by step](store/assets/en/4-new-purchase-order.png)](store/assets/en/4-new-purchase-order.png) | [![Key figures and spend](store/assets/en/5-finance-overview.png)](store/assets/en/5-finance-overview.png) |
| Guided steps, live checks, and a summary of what is missing. | Key figures, month by month, by supplier and by department. |

Screenshots use the built-in demo: every name, supplier and amount is made up.

## Get Started

1. Install PO Boost in Microsoft Edge from its [Edge Add-ons listing](https://microsoftedge.microsoft.com/addons/detail/dpganijiingbehknahhmijpklbanpmaj) (or [load it from source](#build-and-load-locally)).
2. Click its toolbar icon. PO Boost opens in a full browser tab.
3. **Set it up for your organization** (asked once in two steps, changed later in *Settings & help → Organization*):
   - **Configuration link** (recommended): the link your organization gives you, with its key if the settings are encrypted. PO Boost then keeps the settings up to date by itself.
   - **Other ways**: a settings file, copied text, or your Talentia Finance (and VDoc) addresses typed in.
   - **Try it with made-up data**: on the same screen, **Start the demo** opens the built-in demo in one click; nothing is sent anywhere.

   PO Boost shows the settings before it uses them; your browser then asks to let it reach those addresses, and no others.
4. Choose the simplified or the advanced view (and your role: creating and receiving, monitoring, or both), then **Sign in**: Talentia's sign-in opens in a background tab of a "PO Boost" group and closes once Talentia Finance answers.

The [user guide](docs/user-guide.md) explains every page.

**The official PO Boost** is the one on that listing: its extension id is `dpganijiingbehknahhmijpklbanpmaj` (in `edge://extensions`, with **Developer mode** on), and its archive is the one of this repository's [tagged release](https://github.com/RobinMJD/po-boost/releases) of the same version. An extension with another id is not that build, whatever its name or looks; a copy loaded from source or from a release archive gets an id of its own.

## Organization Settings

Everything that ties PO Boost to one organization lives in its settings, never in the code:

| Field | What it is |
| --- | --- |
| `name` | The organization's name, shown in *Settings & help* (optional). |
| `talentia.url` | Talentia Finance's address, for example `https://yourcompany.finance.talentiacloud.com`. Like VDoc's, one site: `https`, a plain host (letters, digits, dashes and dots; no wildcard, `%` or `_`). |
| `talentia.signInName` | The name in Talentia's sign-in link, after `/talentiaAuth/sso/`. |
| `vdoc` | Optional, for approvals in VDoc: its address (`url`), its purchase order application (`ordersApp`), process (`process`), lists (`listBlock`, `tasksBlock`) and their titles (`listTitle`, `tasksTitle`), the state once approved (`approvedState`), the state once sent to the supplier (`sentState`), and the word naming the e-mail step (`mailWord`), and (1.101) `mail`: keep sending the PO's e-mail in VDoc, a link to a translation tool, ready texts by language ([organization settings](docs/organization-settings.md)). Its names (`ordersApp`, `process`, `listBlock`, `tasksBlock`) are never dots alone (`.`, `..`); `approvedState`, `sentState` and `mailWord` have at least 4 characters, and a PO is sent when its VDoc state is `sentState`, or starts with it followed by neither a letter nor a digit (accents, case and spacing aside). |
| `lineLists` | Optional starter lists of categories, subcategories, items and units, offered before Talentia's own lists are read. |
| `version`, `revision` | The format: `1`, or `2` (1.69) for settings with a companion service; `revision`, optional, an integer the organization raises with each change. |
| `contact` | Optional (1.96): an e-mail address, the link of a Teams chat or another `https://` page to reach whoever manages the settings: its button says *Send an e-mail*, *Contact on Teams* or *Contact*. See [the contact button](docs/organization-settings.md#the-contact-button). |
| `updates` | Optional (1.96), for the file at a configuration link: `link`, the new link when the settings move, and `nextKey`, the next key of encrypted settings. See [docs/organization-settings.md](docs/organization-settings.md#contact-new-link-and-next-key). |
| `receipts` | Optional (format 2): the organization's defaults for three receipt settings, each optional: `fiscalYearStart` (1–12), `yearEndDay` (the fiscal year's last month's due day, 1–28, or 0 for its last day) and `validationDay` (finance's validation day, 1–28). They apply until a user chooses their own in *Settings & help → Receipts*. `askReason` (1.76, `true` or `false`, `false` unless said): whether lowering a quantity in a receipt plan's review asks for a reason. |
| `budgets` | Optional (format 2, 1.80): how budget line IDs are written on PO lines, for *Budgets* (`lineRef`: `pattern`, a regular expression a whole *Référence externe* matches, and `searchLabels`, `true` to look in the lines' and the PO's labels too). `vdoc` is no longer used since 1.93 and still accepted. See [docs/organization-settings.md](docs/organization-settings.md#budgets-budget-line-ids-on-po-lines-180). |
| `companion` | Optional (format 2): the organization's companion service, which PO Boost exchanges files with (a receipt plan imported, a snapshot in days exported): its name, address, API path, sign-in (kept for a later version), features and the companies and suppliers it may see. See [docs/companion.md](docs/companion.md). |
| `articleGuide` | Optional (format 2, 1.88): the budget heading and category each Talentia article is for, as the organization's controlling team publishes them. Shown beside each article when a PO line's item is chosen and in *Budget categories* (New PO, *Finance → Budgets*). See [docs/organization-settings.md](docs/organization-settings.md#article-guide-budget-categories-of-the-articles-188). |
| `attributes` | Optional (format 2, 1.97): the facts people can set on purchase orders (type of purchase, period covered, team, project…), with their kinds, values and what suggests each. See [docs/organization-settings.md](docs/organization-settings.md#attributes-of-pos-197). |
| `services` | Optional (format 2, 1.74): the services the organization works with, 10 at most: each one's `id`, `name` (one text, or `{ "en", "fr" }`), `origin` (`https`, one site), `manifest` path, `channel` (`companion/1`), `auth` (`session`), `features` (each `allow` or `deny`, denied unless said) and `scope` (companies, suppliers). Shown in *Settings & help → Organization → Services*; since 1.75 a service with `channel` `companion/1` and `auth` `session` works through its own site once the user allows PO Boost there (the `companion/1` protocol). See [docs/companion.md](docs/companion.md). |
| `sync` | Optional (1.99): the organization's Microsoft Entra tenant IDs, whether sync needs one of their work accounts, and whether sync, and the sync of the configuration link and key, are on by default or locked. See [docs/organization-settings.md](docs/organization-settings.md#sync-between-computers-199). |

See [`docs/organization-settings.sample.json`](docs/organization-settings.sample.json) for a complete example, with placeholder values. *Settings & help → Organization → Export the settings file* writes the file in use, ready for colleagues. Settings can also be pasted, and added on top of those in use (a service's settings, say; [the rules](docs/organization-settings.md)).

**The configuration link (1.96).** Publish the settings file at an `https://` address and give your users that link. PO Boost reads it again every 6 hours, at browser start when needed and after each update of its own. New sites, and anything shared with them, wait for the user's confirmation. The file may be clear or encrypted and signed; *Settings & help → Organization → Prepare the settings file* (or `dev/scripts/settings-file.mjs`) creates the keys and the file. On managed computers, IT can give the link and the key through the [browser's policies](docs/organization-settings.md#deployment-through-the-browsers-policies). See [the configuration link](docs/organization-settings.md#updates-the-configuration-link-196). A link is read without following a redirect, and never from a page under `/talentiafinance/`, `/talentiaAdmin/`, `/talentiaAuth/` or `/vdoc/`, on any site: some of Talentia's and VDoc's pages change data when opened.

## Local-First By Design

- PO Boost has no server of its own and no analytics, tracking or advertising.
- It talks only to the addresses in your organization settings, through your own session, and to the address of your configuration link, read again by itself (every 6 hours, at browser start when needed, after an update).
- What it keeps (drafts, templates, purchase orders sent, receipts entered, notes, follow-ups, colleagues' names, preferences) stays in your browser. Backups are encrypted with a password you choose, and restore everything on a new computer; the access to your organization's settings (link and key) is encrypted a second time, with a recovery code of its own (1.96). *Sync between my computers* (1.85, off by default) brings your own settings and work, never what Talentia holds, to your other computers through your browser's own sync: no server, no sign-in of its own. When your organization's settings allow it (1.99), it can also bring the configuration link and key, only to a work account they approve: only your account's domain is sent, to Microsoft, to check it.
- It never sees a password. It reads Talentia's session cookies only to keep a one-way digest of them, so that a receipt page left open after a crash is closed in the right session.
- Every write to Talentia (a purchase order, a receipt, a cancellation, a file, a shared note, an owner, attributes) happens only after you confirm it, and is checked on Talentia's own lists afterward. A few reads change Talentia's state as its own pages do, without asking, and save nothing: checking whether a locked purchase order still is (or reading its lines when Talentia offers no view of it) opens its receipt page and leaves it at once (*Abandonner*); a receipt page left open by a crash is left at the next start; opening a purchase order's view (for its lines, its notes or its owner, also ahead of time and in a gentle background scan) makes Talentia keep its shared notes there. [SECURITY.md](SECURITY.md) says when, and why.
- It opens only the two purchase order functions of Talentia and, for colleagues' names, its list of users (when your account may), keeping only each login and name. The `alarms` permission and the optional `notifications` permission (asked for only when you turn the reminder on) keep the counts on its toolbar icon current and show an optional reminder (off by default); nothing is sent anywhere.
- A companion service (1.69) is never contacted: PO Boost reads the receipt plan file you import and saves a snapshot file (days only, no amounts, no names) that you give it yourself. A service named in the settings (1.75) is contacted only on its own site, once you allowed PO Boost there (the `scripting` permission and that site's access), through your session there: its page's offers open a review in PO Boost, and data goes to it (receipt results, a snapshot: days only, no amounts, no names) only after you confirm. PO Boost's page script there reads nothing of the page and calls no other site.
- The demo runs a built-in copy of Talentia and VDoc in its tab: nothing is sent anywhere, and what you do in it stays apart from your own data.

Read the complete [privacy policy](PRIVACY.md).

## Requirements And Limits

- Microsoft Edge 116 or later (not in private windows).
- A Talentia Finance account with access to purchase orders (*engagements*); VDoc for approvals, if your organization uses it.
- PO Boost follows Talentia's own pages and rules: it cannot do what your Talentia account cannot. Talentia's pages can change; PO Boost then says what it could not read rather than guess.
- [Limitations](docs/user-guide.md#limitations) lists what is inferred rather than observed.

## Technical Reference

### Build And Load Locally

PO Boost is plain JavaScript modules, with no build step. Development tooling lives in `dev/` and needs Node.js 24 or later.

1. Open `edge://extensions` and turn on **Developer mode**.
2. **Load unpacked**, and choose the `extension/` folder.
3. Pin **PO Boost** and click it.

To update that copy, replace the folder's files, then click **Reload** on PO Boost's card in `edge://extensions`. Restarting the browser alone is not enough: Edge would keep running the earlier background script.

### Tests

```bash
cd dev
npm ci                                  # once: playwright-core, pinned
npx playwright-core install chromium    # once: its Chrome for Testing build
npm test                                # unit and integration tests, against the local Talentia mock
npm run test:e2e                        # the real extension in Chrome for Testing, against the mock
E2E_SHOTS=/tmp/shots npm run test:e2e   # the same, saving screenshots
E2E_MOTION=1 npm run test:e2e           # the same, with animations on
npm run mock                            # the mock on http://127.0.0.1:8787
node scripts/build-dev.mjs --base http://127.0.0.1:8787 --out /tmp/po-boost-dev   # a build pointed at the mock
```

The mock is the extension's own copy of Talentia Finance and VDoc (`extension/lib/demo/`), served by `dev/mock-talentia/server.mjs` on this computer only. It answers from synthetic pages and answers: every person, supplier, code, number and amount in them is made up. The built-in demo runs the same copy inside the extension.

### Release And Store Packaging

1. Set `version` in `extension/manifest.json`, add its line to [CHANGELOG.md](CHANGELOG.md), and write `docs/releases/vX.Y.Z.md`.
2. `npm test`, then `npm run test:e2e`, from `dev/`.
3. `npm run package` writes `dist/po-boost-X.Y.Z.zip`, with its SHA-256 and the SHA-256 of each file in it. It refuses, and says why, when the extension holds a file a release does not, a server is built in (`config.js` must be the released one, to the byte), the permissions, security policy or manifest keys are not the expected ones, the network rules are not exactly PO Boost's (Origin and Referer on its own requests to an organization's Talentia and VDoc paths, checked for more than one organization, installed by `background.js` alone), code opens a Talentia function other than `ENGDE`, `ENRDE` and `USERS` (or reads Talentia's administration beyond the list of users), a development hook or console output is reachable, a file or an image's texts hold a token, a key, an e-mail address or an `http://` address, or a backup could be saved or read without its password. The same files give the same archive, byte for byte.
4. The same archive goes to the GitHub release and to the stores; [`store/`](store/README.md) holds the listing texts and images.

### Repository Layout

- `extension/`: the extension (Manifest V3), as released.
- `dev/`: tests, the Talentia mock and its synthetic fixtures, and the build, packaging and store-image scripts.
- `docs/`: the [user guide](docs/user-guide.md), the [code map](docs/code-map.md), release notes, and the sample organization settings.
- `store/`: the store listing texts and images.
- `dist/`: release archives (ignored by Git).

### Test And Demo Data

PO Boost is public and stays agnostic of any organization: what is specific to one belongs in its organization settings, never in the code. Fixtures, mocks, tests, the demo and the docs use made-up data only, with codes that are obviously fake and cannot match a real format:

- companies `999001`, `999002`, … (never `00xxxx` or other real-looking codes);
- cost centers and projects `CC-TEST`, `PRJ-TEST` (never `C5xxxx`);
- suppliers `SUP-TEST-1`, …; accounts `000000`, `000001`, … (never `6xxxxx`);
- categories, departments and units `TEST-CATEGORY`, `TEST-ENTITY`, `TESTUNIT`;
- people `John Doe`, `Alex Martin`, and `example.com`/`example.org` addresses.

Never copy a captured page, answer, log, HAR file or screenshot as is: rewrite every name, code and amount first.

## Disclaimer

PO Boost is an independent project. It is not affiliated with, endorsed by, or supported by Talentia Software or the publishers of VDoc. Talentia and VDoc are trademarks of their respective owners.

## License

[MIT](LICENSE). Icons are adapted from [Feather Icons](https://feathericons.com) (MIT).

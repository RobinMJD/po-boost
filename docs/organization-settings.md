# Organization settings: sources, layers and updates

PO Boost works from one set of **organization settings** (the format: [README](../README.md#organization-settings), a complete example: [`organization-settings.sample.json`](organization-settings.sample.json), services and the companion: [companion.md](companion.md)). Since PO Boost 1.74 those settings may be made of several **sources**: a base, and settings added on top of it.

## Where settings come from

At first start, and from *Settings & help → Organization → Add or replace settings…*, the setup has two steps (1.96):

1. **Settings**: the **configuration link** (`https://`), the main way. Under **Other ways**: a file, copied text (512 KB at most each), or the addresses typed in. Encrypted settings, wherever they come from, ask for their key next.
2. **Check**: the organization and revision, whether the settings are encrypted and signed and whether they update by themselves, the addresses used, what turns on (first start) or what changes, with every value folded under *All the details*. Then **Start** (first start), **Apply** or **Keep current** (Settings & help).

With settings in use, the review offers **Replace all** or **Add on top** for whole settings; settings holding only some parts (a service's, say) are always added on top. PO Boost never shows the settings' raw text: pasted text says what was recognized, or what is wrong.

Nothing is used before the review is confirmed, and the browser is asked for the Talentia and VDoc addresses only then.

## Settings in layers

**Replace all** makes the settings read the new base, alone. **Add on top** merges the added settings into the settings in use by these rules, in order (the base first, then each addition):

| Part | Rule |
|---|---|
| `name`, `revision`, `contact` (1.96), `invoiceLinks` (1.81), `articleGuide` (1.88), `attributes` (1.97) | Replaced as a whole when the added settings give them. An article guide is one published version: rows of two versions are never mixed, the latest source giving it wins. |
| `talentia`, `vdoc`, `receipts` | Field by field: only the fields the added settings give replace those in use (`talentia.signInName` alone, say). `vdoc.labels` (1.81) is replaced as a whole. |
| `budgets` (1.80) | Field by field at its first level: `lineRef`, `vdoc`, each replaced as a whole when given. |
| `companion` | Field by field at its first level: `protocol`, `name`, `url`, `apiBase`, `auth`, `features`, `scope`, each replaced as a whole when given. |
| `lineLists` | By their key (company, nature, field, category, subcategory): an added list replaces the list of the same key; others are added. |
| `services` | By `id`, or by address (`origin`, 1.74.1): an added service replaces the service of the same `id` or the same address as a whole, in its place (none of its earlier values stays; the review says which one it replaces); others are added after. Never two entries for one service. |
| anything else | Ignored. |

Added settings may be **partial**: a file holding only `services` (with `"version": 2`) is a valid addition, but not a base (it names no Talentia: PO Boost says to add it on top). Each part must still be of the right kind (`services` a list, each with an `id`; `vdoc` an object…), and the **result** is checked with every rule of a whole settings file: a result that would not be valid is refused, saying why, and nothing changes.

At most 10 sources. An added file or pasted text that no longer sets anything (every value it set was set again since) is dropped; a link added again replaces itself where it was.

### One service, once (1.74.1)

A `companion` block whose `url` is the `origin` of an entry of `services` is that service's legacy alias: one service is shown and used, the entry of `services` winning; the companion only fills a feature the service does not name. Its API path and sign-in details are not shown for a service using its own session. Both are kept in the settings and in the file exported.

### Scope

`companies`: none listed means all the companies you use in PO Boost (no restriction), shown *All your companies*; otherwise *N companies*, their codes on hover. `suppliers`: none listed means no supplier, **nothing shared** (data minimization), shown *No supplier: nothing shared*; otherwise *N suppliers*. The companion snapshot follows the same rule.

### Sensitive changes

Shown in red in the review, counted above it, before anything is used: Talentia's and VDoc's addresses (`talentia.url`, `vdoc.url`), a service's `origin`, `auth` and `scope` (and a service added), the companion's `url`, `auth` and `scope`, (1.81) the sites and paths of `invoiceLinks`, and (1.98) a service's `manifest` and `channel`, a feature turned on for a service or the companion, and `vdoc.invoices`.

### Sources

The settings in use remember their sources, in this browser only: `{ id, kind: file | link | paste | manual | demo | service, label, url (a link's, or a service's path), service (a service's id), role: base | added, at }`, and which source set each value (each Talentia, VDoc, receipts and companion field, each starter list, each service). *Settings & help → Organization* lists them (**Made of**, numbered, each with its date in `yyyy-MM-dd` and whether it can be checked for updates, as the setup's summary does), says beside each part which file or link it came from once there are several, and *Settings & help → Organization → Services* names the source of each service's values. **Export the settings file** writes the result as one file, without its sources.

## Updates: the configuration link (1.96)

PO Boost reads every link of the settings in use again by itself, in order (the base, then those added on top):

- **every 6 hours** while the browser is open (after 30 minutes when the network failed);
- **when the browser starts**, if the last check is older than that;
- **after each PO Boost update**, because a new version may know settings the previous one skipped;
- on **Refresh now** (*Settings & help → Organization*).

One refresh runs at a time, whatever the number of tabs. Links are read with the user's session on their site, never through a redirect, never from a page of Talentia's or VDoc's applications. Only what came from that link is replaced: settings added on top stay. A link that cannot be read keeps its last settings.

PO Boost keeps the browser's permission for the sites of the links in use, and gives it back once a link is replaced or removed. A link added before 1.96 no longer has that permission: a popup asks for one click to allow it.

### What applies by itself

| Read from the link | What happens |
|---|---|
| A change that adds no address and shares nothing more | Applied. Open pages say *New organization settings are ready* with **Reload**; a page left hidden for 5 minutes with nothing being typed or done reloads itself. Nothing reloads under a form, a dialog or work in progress. |
| Another address for Talentia or VDoc, another VDoc invoice list, another site for invoice links, a service or companion added, or changed in its address, manifest, channel, sign-in or scope, or with a feature turned on | Not applied: the user reviews and confirms it. Until then the settings in use stay as they are. |
| Settings changed without a higher `revision` (1.98), or signed ones without any | Not applied: PO Boost can't tell which are the newer ones, so the user reviews and confirms them. A clear file that never had a revision goes on applying. |
| A lower `revision` than the one in use | Not applied by itself; **Refresh now** offers it for review. |
| A clear file where a signed one was read before | Refused. Adding the link again by hand accepts it, with a warning. |
| A file no kept key opens | A popup asks for the new key, says why, and that the settings in use keep working but no longer update without it. |

*Settings & help → Organization* shows for each link when its settings were last loaded, when it was last checked, the next check, what went wrong and what to do.

Settings from a file, copied text or typed addresses cannot be read again. PO Boost suggests asking for the link (and its key), at most once every 30 days, and *Settings & help → Organization* says it permanently.

Popups about the link come one at a time, never within a day of another one (the one about [settings not set up](#settings-not-set-up-195) included, which then carries the advice about the link), and come back after 7 days while something is still needed.

### Restored from a backup

A user's backup (1.96) can bring the link, the key and the settings last read to a new computer (*Other ways → Restore a backup* on the first screen, or *Settings & help → Data & backups*). The user reviews them and allows the sites as usual; PO Boost then reads the link at once. The signature and revision rules above still apply, and a backup never brings back a revision older than the one in use. If the link no longer gives access, the restored settings work and PO Boost says to ask for a new link. Settings given by a browser policy are not in backups, and the policy always wins.

So changing the key also cuts off the access kept in old backups: whoever restores one is asked for the new key.

### Contact, new link and next key

Three optional fields help whoever manages the settings:

```json
{
  "version": 2,
  "revision": 12,
  "contact": "settings@example.com",
  "updates": {
    "link": "https://settings.example.com/po-boost.json",
    "nextKey": "POB1…"
  }
}
```

| Field | Meaning |
|---|---|
| `contact` | An e-mail address, the link of a Teams chat, or another `https://` page: a button then reaches you, instead of *ask whoever manages PO Boost*. See [below](#the-contact-button). |
| `updates.link` | The settings moved: PO Boost reads the new link, and switches to it only once that worked. Until then the present link stays in use. A new link on another site is not even read until the user agrees to that site, named on screen (1.98); one on the same site is followed by itself. Publish the settings at the new link first, then add this field at the old one, and leave the old file there until everyone has moved. |
| `updates.nextKey` | The users' key of the next key pair, for encrypted settings only: see below. |

`updates` belongs to the file at the link: it is never shown, exported or merged.

### The contact button

| `contact` | The button | What users see in the settings |
|---|---|---|
| `settings@example.com` | **Send an e-mail** starts an e-mail, its subject and text filled in | The address |
| `https://teams.microsoft.com/l/chat/0/0?users=settings%40example.com` | **Contact on Teams** opens a chat with that person, a text filled in | *Teams chat with settings@example.com* |
| `https://teams.microsoft.com/l/chat/19:…@thread.v2/conversations` | **Contact on Teams** opens that group chat, for its members | *Teams chat* |
| `https://help.example.com/form` | **Contact** opens the page | The page, without its query |

A Teams chat is recognized on `teams.microsoft.com` and `teams.cloud.microsoft` only, by a path that starts with `/l/chat/`. *Prepare the settings file* makes the first kind of chat link from an address, and takes the second from Teams (*Copy link* on the chat, or on one of its messages).

The text says what is needed (a new link, a new key, or the names of the settings that are missing), PO Boost's version and the settings' revision. It never holds the configuration link, a key, a sign-in name or anything about purchase orders. Users read it and can change it before they send it; PO Boost sends nothing itself. To use your own text in a chat with one person, add `&message=…` to the link: PO Boost then leaves it as it is. Teams takes a text only in a chat link made from addresses, and may leave it out when that chat already exists. A link to a group chat opens as you gave it.

**Links that hold an access token.** Some storage services give access through the link itself, with a token in its query (`https://files.example.com/po-boost.json?sig=…`). Whoever has such a link can use it, so make its access read-only, limited to that one file, and long enough to live between two renewals. Before it expires, make the next link and publish it in `updates.link`, early enough for every PO Boost to read the settings once more; remove it from there or replace it when you renew again, never leaving an older link. When only the token changes, PO Boost treats it as the same link: the new one replaces the old one, the key is kept and nothing is asked. The same goes for a new link pasted by a user or given by the browser's policies. Two links whose queries name different files (`id=`, `file=`, `path=`…) stay two links. An expired link (HTTP 401 or 403) keeps the settings in use, and PO Boost says to ask for a new link, with **Contact** when the settings give one. PO Boost shows links without their query, as `https://files.example.com/po-boost.json?…`, everywhere but in the field where a link is typed.

### Encrypted settings

A settings file is either clear JSON, as before, or encrypted **and** signed. PO Boost tells them apart by itself.

- **Your key file** (`po-boost-owner-key`) encrypts and signs. Keep it safe and share it with nobody. Without it you cannot publish with that key again.
- **The users' key** (`POB1…`, one line of 164 characters) opens the settings and checks who signed them. It cannot sign: someone who has it cannot publish settings PO Boost would accept. Give it with the link, by another way if you can.

The users' key is asked once per computer and kept in this browser's local storage (`orgLinks`). It is never in an exported settings file, a log or a message. It leaves the computer in one case only: with [sync of the link and key](#sync-between-computers-199), in the browser's sync of an approved work account. A user's own backup can hold it with the link, encrypted twice: with the backup's password, and with a recovery code shown once at export ([backups](user-guide.md#backups-and-shared-templates)). Encryption protects the file where it is published. It does not protect the settings from someone who can use the computer.

**Changing the key without asking anyone.** Publish the file for the current and the next key pair, with the next users' key inside (*Create the next key*, or `--next`). Each PO Boost keeps the next key when it refreshes. Once everyone has refreshed, publish for the next pair only. Someone who missed that period is asked for the new key.

**Cutting a key off at once** (it leaked): publish for a new pair only. Every user is asked for the new key, and keeps the current settings meanwhile.

### Preparing the file

*Settings & help → Organization → Prepare the settings file* makes it in the browser and sends nothing: start from the settings in use or a file, set the revision (required for an encrypted file since 1.98: it is what tells an older file put back at the link), the contact (*E-mail*, *Teams chat* or *Web page*, with a button to try it) and the new link, choose *Encrypted and signed* or *Clear text*, create or open your keys, then **Make and check the file**, which opens the result as users will before it is saved.

For automated publishing, the same from the command line (Node.js 24):

```bash
node dev/scripts/settings-file.mjs keys  --out <folder>
node dev/scripts/settings-file.mjs seal  --in settings.json --owner <owner key file> --out po-boost.json --revision 12
node dev/scripts/settings-file.mjs seal  --in settings.json --owner <owner key file> --next <next owner key file> --out po-boost.json
node dev/scripts/settings-file.mjs clear --in settings.json --out po-boost.json
node dev/scripts/settings-file.mjs check --in po-boost.json --key <users' key file>
```

`--owner env:NAME` reads the owner key from an environment variable, for a pipeline's secret. `--contact` and `--link` set those fields (an empty value removes them); `--contact` takes an e-mail address, `teams:settings@example.com`, the link of a Teams chat or an `https://` page, and `check` says what the button will do. Keys are written to files, never printed. The link must answer the file itself, without a redirect.

### The encrypted file's format

```json
{
  "format": "po-boost-sealed-settings",
  "version": 1,
  "cipher": "ECDH-P256+HKDF-SHA-256+AES-256-GCM",
  "signature": "ECDSA-P256-SHA-256",
  "iv": "…",
  "data": "…",
  "keys": [{ "id": "…", "epk": "…", "iv": "…", "key": "…", "sig": "…" }]
}
```

The settings are encrypted once with a random AES-256 key. That key is encrypted for each key pair (1 to 10) with a one-time ECDH key. Each pair signs the whole file but the signatures, checked before anything is decrypted. An unknown `version` or algorithm is refused. Everything uses the browser's own WebCrypto (`lib/org-envelope.js`), no library. Values are in base64url; the pair's `id` is the first 8 bytes of the SHA-256 of its signature-checking key.

### Deployment through the browser's policies

On managed computers, IT can give the link and the users' key through the browser's policies, so users have nothing to paste. Two texts, declared in `extension/managed-schema.json`:

| Name | Value |
|---|---|
| `configurationLink` | The `https://` link of the settings file. |
| `configurationKey` | The users' key (`POB1…`), when the file is encrypted. |

An object, `sync`, sets what the settings file's [`sync` section](#sync-between-computers-199) sets (1.99), with the same names; each value the policy gives replaces the file's. A value that cannot be read is ignored.

`<extension id>` is the one shown on the browser's extensions page (`edge://extensions`).

- **Edge on Windows** (Group Policy or Intune): two string values under `HKEY_LOCAL_MACHINE\SOFTWARE\Policies\Microsoft\Edge\3rdparty\extensions\<extension id>\policy`. For Chrome, `SOFTWARE\Policies\Google\Chrome` instead.
- **Linux**: a JSON file in the browser's managed policies folder (`/etc/opt/edge/policies/managed/` for Edge):

```json
{ "3rdparty": { "extensions": { "<extension id>": { "configurationLink": "https://settings.example.test/po-boost.json", "configurationKey": "POB1…" } } } }
```

`edge://policy` shows what the browser received. What PO Boost does with it:

- **First start**: the link is filled in. The user chooses **Continue**, allows the site when the browser asks, reviews the settings and uses them. The key is not shown nor asked. PO Boost asks for the site through the browser: these two values do not allow it.
- **Already set up another way**: a popup, and a note in *Settings & help → Organization*, propose the link. **Later** keeps the current settings; the popup returns after 30 days. Settings that moved to another link by themselves (`updates.link`) are not asked again.
- **Key changed**: PO Boost tries the policy's key, after the ones it knows, on every link in use, and reads the links again as soon as the browser receives another one. Users have nothing to do.
- **Policy removed**: PO Boost keeps its settings, its link and the last key that worked.

A policy is not a safe: anyone using the computer can read the key in `edge://policy`. The owner's key file must never be put there.

### Services' pages, and services that move

Settings a service gave from its page (1.75, `refreshSettings`: source *{service}'s page*) are read again only on **Refresh now**, through that service's signed-in tab, never anonymously; a service not connected then is named and keeps its last settings. A link on the site of a connected service that moves to another site (its `origin` changed, its `id` the same) follows it once the new settings are applied: same path, new site, said in the review (1.89.1, [a service that moves](companion.md#services-format-2-po-boost-174)).

## Sync between computers (1.99)

*Settings & help → Data → Sync between my computers* copies the user's preferences and own work to their other computers through the browser profile's sync ([user guide](user-guide.md#sync-between-my-computers)). Without a `sync` section, it works as before: off until the user turns it on. The optional section (format 2) sets where it may run, whether it starts on by itself, and whether the **configuration link and users' key** go too, so that a new computer can set itself up.

```json
{
  "version": 2,
  "sync": {
    "tenants": ["11111111-1111-4111-8111-111111111111"],
    "accounts": "approved",
    "data": { "default": "on", "userCanChange": false },
    "linkAndKey": { "default": "on", "userCanChange": false }
  }
}
```

| Field | Meaning | Without it |
|---|---|---|
| `tenants` | The IDs of your Microsoft Entra tenants (1 to 20). Needed for `"accounts": "approved"` and for the link and key. | No tenant: the link and key are not offered. |
| `accounts` | Where sync may run: `any` account, or `approved` work accounts of these tenants only. | `any` |
| `data.default`, `linkAndKey.default` | `on`: turned on by itself. `off`: the user turns it on. | `off` |
| `data.userCanChange`, `linkAndKey.userCanChange` | `true`: the default is a starting value only, a choice the user made always wins, and a new revision never overwrites it. `false`: the default is enforced, the switch is locked with *Set by your organization*; the user's own choice is kept for when it is unlocked. | `true` |

Common settings: sync where it is wanted, `{ "data": { "default": "on" } }`; on by itself on work accounts only, add `"accounts": "approved"` and `tenants`; never, `{ "data": { "default": "off", "userCanChange": false } }`.

**The link and key** go only with sync turned on, only from an approved work account, whatever `accounts` says. What goes: the link, the users' key (and the next one, while keys change), the tenant list, Talentia's address, the organization's name, the computer's name and the date. Only settings that come from a configuration link are shared. A computer without settings shows them in the setup (*Settings from your other computer*) with the settings' site and Talentia's address, and waits for a click: nothing is applied by itself, and an unsigned file is refused if the link served signed ones. A computer already set up takes a changed key of its own link; it never switches to another link by itself. Turning the option off or sync off removes them when this computer sent them; *Delete the synced copy* removes them whoever sent them, and *Delete all PO Boost data* removes the ones this computer sent; a computer where the option is still on sends them again.

**Approved work accounts.** PO Boost reads the account of the browser profile (**Microsoft Edge only**; in other browsers no account is approved). The account's ID must have the form of a work account's (a GUID; personal Microsoft accounts have another form, observed in Edge 159 on macOS and documented by neither browser nor Microsoft, so any other form is refused). Then the domain of its address, and nothing else, is sent to `https://login.microsoftonline.com/<domain>/v2.0/.well-known/openid-configuration`, which names that domain's tenant. The address stays on the computer. A tenant found is kept one hour. The account is checked before each sync.

| Account | With `"accounts": "approved"` | Link and key |
|---|---|---|
| Work account of a listed tenant | Sync runs | Synced |
| Work account of another tenant, or personal account | Sync off; the account's copy of the data is kept | Removed from that account's sync |
| Not signed in, no tenant for the domain | Sync off | Not sent |
| Could not be checked (offline, an error) | Nothing sent; checked again later; Settings says so | Not sent, nothing removed |

**The permission.** Reading the account needs the browser's `identity.email` permission, which a browser only grants at a click. It is optional, so an update never disables PO Boost: when the settings turn sync or the link and key on, one step (at setup, or a banner for people already set up) asks for it with a single button. Refused, sync stays off and everything else works; *Settings* offers the button again.

**Limits.** PO Boost cannot turn the browser's own sync on, or see whether it is on: if it is off in the profile or blocked by IT, the copy stays on the computer. With `data` enforced on, *Delete the synced copy* deletes it, and the next sync makes a new one from this computer.

`settings-file.mjs check` refuses `"accounts": "approved"` or `linkAndKey` on without `tenants`, and `linkAndKey` enforced on while `data` is enforced off. PO Boost treats them as off. Only whole settings carry `sync`: an addition's is ignored. PO Boost 1.96 to 1.98 accept a file with `sync` and ignore it (their *Export the settings file* leaves it out).

## The e-mail to the supplier (1.101, optional)

VDoc sends each approved PO to the supplier by e-mail. PO Boost sends it from its own window, through VDoc's own steps, when `vdoc.tasksBlock` is set and the user signs in as the person VDoc expects. `vdoc.mail` (all of it optional) changes that:

```json
"vdoc": {
  "mail": {
    "translation": { "name": "Company translator", "url": "https://translate.example.com" },
    "templates": [
      { "lang": "de", "message": "Guten Tag,\n\nanbei unsere Bestellung {po}.\n\n{signature}" }
    ]
  }
}
```

- `translation`: your company's approved translation tool, offered as a link under the message. PO Boost sends it nothing: the user copies the message and pastes it there.
- `templates`: ready messages by language (`de`, `pt-BR`…; at most 10, one per language, 4,000 characters each). The window offers **Use the text in German** and so on, which replaces the message. `{po}` is the PO number, `{company}` the company, `{signature}` the closing lines of VDoc's own message (its last paragraph).
- `inVdocOnly: true`: PO Boost does not send these e-mails; the next action stays **Send in VDoc**, as before 1.101.

The link and the ready messages count as sensitive changes (in red) when they change. Sensitive means a change needs your confirmation, not that the value is secret: like the other organization settings, they are in the exported settings file and in the settings backup, so that colleagues get the same settings. Don't put a password, a token or any other secret in the link. PO Boost 1.100 and earlier ignore `vdoc.mail`.

## Settings not set up (1.95)

`extension/lib/org-status.js` says what each setting turns on. A popup (`ui/org-notice.js`) announces, once, those missing whose features are **off** or **limited** (the invoice payments only while *Budgets* is on); *Settings & help → Organization → What your settings turn on* shows them all.

| Setting | Missing when | Without it |
|---|---|---|
| `vdoc` | no `vdoc` | **Off**: who must approve each PO and their comments, the VDoc PDF and budget of a PO in approval, the e-mail to supplier step, the POs waiting for you (and the icon's count), Team approvals by approver. |
| `vdoc.tasksBlock` | `vdoc` without it | **Limited**: your own VDoc tasks are not read; links open the PO's page, and e-mails to suppliers are sent in VDoc. |
| `vdoc.mailWord` / `vdoc.approvedState` | `vdoc` with neither | **Limited**: approved POs still to e-mail to the supplier are not pointed out. |
| `vdoc.invoices` | `vdoc` without it | **Limited**: the **PO PDF** button finds only the POs VDoc's order list shows you (or opened before). |
| `vdoc.invoices.payments` | `vdoc` without it | **Off**: invoiced and paid amounts in *Budgets*, and the payment options of *Settings → Pages & features*. |
| `budgets.lineRef.pattern` | not given | **Limited**: a line's *Référence externe* is taken whole as its budget line ID. |
| `invoiceLinks` | none | **Off**: no *Open in …* link on invoices under receipts. |
| `articleGuide` | none | **Off**: no budget heading or category beside items, no search by heading, no *Budget categories* list. |
| `attributes` | none | **Limited**: no common list; people only have the attributes they add themselves, and those already on POs. |
| `receipts.fiscalYearStart`, `yearEndDay`, `validationDay` | not all given | **Default values** (not announced): fiscal year from January, accruals on day 1, the year's last month due day 15, or the user's own in *Settings → Receipts*. |
| `lineLists` | none | **Default values** (not announced): Talentia's lists; codes of a nature with no PO yet are typed by hand. |

`companion`, `services`, `name`, `revision`, `vdoc.labels`, `vdoc.mail`, `receipts.dayRateRange` and `receipts.askReason` (companion only), `budgets.vdoc` (unused) and `sync` (a choice, not a missing feature) are not listed. The ids announced are kept in `chrome.storage.local` (`orgNoticeSeen`): a later setting missing is announced once more.

## Receipts: a reason for a lowered quantity (1.76)

`receipts.askReason` (`true` or `false`, optional, `false` unless said) decides whether a quantity lowered in a receipt plan's review asks why (*partial*, *correction*, *advance*). Without it, receiving less than was validated is routine: no warning, no question, the rest stays to receive, and the acknowledgment sent to the service says `partial`. It is read, merged field by field and shown with its source as the other receipt defaults (*Reason for a lowered quantity: Asked / Not asked*).

`receipts.dayRateRange` (optional, since 1.81) is `{ "min": 150, "max": 2500 }` by default: a line without a unit, with a quantity above 1 and a unit price in that range, is taken to be priced per day (its days count as days in receipt plans and snapshots). Two numbers above 0, `min` below `max`; shown as *Day rate of a line without a unit*.

## Budgets: budget line IDs on PO lines (1.80)

*Budgets* (views/budgets.js) links POs to the user's budget lines by the **budget line ID** written on their lines in Talentia (*Référence externe*, `referenceExterne`). The IDs of the user's own lines are found first, whatever the organization's settings. The optional `budgets` section (format 2) tells PO Boost how the organization writes those IDs, for the ones the user does not have yet and for the *Lines* of the exports:

```json
{
  "version": 2,
  "budgets": {
    "lineRef": { "pattern": "^BL-\\d{5}$", "searchLabels": true }
  }
}
```

| Field | Meaning |
|---|---|
| `lineRef.pattern` | A regular expression (200 characters at most) for a budget line ID: anchored to a whole *Référence externe* (`^BL-\\d{5}$`), or a search pattern (`(?<![A-Za-z0-9])BL-\\d{5}(?!\\d)`). A reference the pattern matches whole is the ID as it is: `BL-00006`. Otherwise the IDs are the parts of the reference it matches (`see BL-00007`, `BL-00007_Q4` give `BL-00007`), never the text around them (1.90.1); a match is never part of a longer code (`BL-000071` gives none). Without a pattern, any non-empty *Référence externe* is a budget line ID as it is (an item's name there would be one: set a pattern). Refused: a repeated group that itself repeats, and three open-ended repeats of the same characters with nothing else between them, as `\w*\d*\w*` (1.98): give each a length, as `\d{1,8}`. |
| `lineRef.searchLabels` | `true`: when a line's *Référence externe* has none, its label is searched, then its PO's description, for the `pattern`'s IDs (only with a `pattern`: PO Boost assumes no shape of its own). `false` unless said. |
| `vdoc` (`app`, `scope`, `ledger`, `categories`, `chart`) | No longer used since 1.93, which does not read VDoc's budget follow-up any more. Settings that have it still load, and it is still checked. |

Each field is optional and checked (a pattern that is not a regular expression, a scope that is not VDoc's, a section without `"version": 2`: refused, saying why). Added on top, `lineRef` and `vdoc` each replace the ones in use as a whole. *Settings & help → Organization* shows them (*Budgets*: the pattern, whether labels are searched), with the source they came from. Nothing in them is ever sent: they only say how to read what Talentia shows the user.

## VDoc invoice table (optional)

With `vdoc.invoices` (1.95), a PO the VDoc order list does not show is also found through one of its invoices: VDoc's invoice table, then an invoice's page, then the PO's page it links to. That serves the **PO PDF** button and the VDoc history on the PO's page. All four fields are needed; the values below are made up:

```json
"vdoc": {
  "invoices": {
    "scope": "uril://vdoc/workflowContainer/invoices-example",
    "table": "Invoice follow-up",
    "poColumn": "PO Number",
    "linkColumn": "Invoice Number"
  }
}
```

`scope` is the `scopeURI` of the table's address and `table` its `commandId` (`/vdoc/navigation/sql?scopeURI=…&commandId=…`); `poColumn` is the column holding the PO number, `linkColumn` the one holding each invoice's link. PO Boost reads it to find a PO it has not found in VDoc yet (at the same time as the order list) when you open that PO or ask for its PDF, and, with `payments` below, to show payments; only with `GET`, at most once every 30 minutes for the browser session (**Read again** reads it at once). A PO with no invoice in the table is not found that way.

### Payments (1.98, optional)

With `vdoc.invoices.payments`, PO Boost also reads what the table says of each invoice:

```json
"vdoc": {
  "invoices": {
    "scope": "uril://vdoc/workflowContainer/invoices-example",
    "table": "Invoice follow-up",
    "poColumn": "PO Number",
    "linkColumn": "Invoice Number",
    "payments": {
      "supplierColumn": "Supplier Name",
      "amountColumn": "Amount",
      "currencyColumn": "Currency",
      "dueDateColumn": "Due Date",
      "paymentDateColumn": "Payment Date",
      "fiscalYearColumn": "Fiscal Year",
      "typeColumn": "Type",
      "entityColumn": "Entity"
    }
  }
}
```

All are needed but `typeColumn`, `entityColumn` and `creditNoteTypes`. Each column setting names a column as the table writes it (120 characters at most). `entityColumn` (for example `"Entity"`) is the company of each invoice, written as `999100 - ACME`: the same PO number can exist in two companies, and without it an invoice of such a number is shown as *company not certain* on a PO, and is not counted on a budget line. Invoices listed more than once with exactly the same details are counted once, and said so. Dates are read as `dd/MM/yyyy`. An amount is taken as the table writes it (the table does not say whether it includes tax); written as text, one mark followed by exactly three digits separates thousands (`1,234` is 1234). A negative amount is a **credit note**: subtracted from totals, never overdue or due soon, and left out of payment delays. If your credit notes are written with positive amounts, name their types in `creditNoteTypes` (with `typeColumn`; up to 10, for example `["Credit note"]`); PO Boost does not guess them. The fiscal year (`2026`, or `2026/27` for one that does not start in January) places an invoice of a PO spread over several years on that year's lines in *Budgets*. A read whose rows lack one of these columns fails, saying so; a table that says it has more rows than it gave is shown as incomplete and not kept.

That turns on, in *Budgets*, the **invoiced** and **paid** amounts of each line (approved or paid invoices of the table's fiscal years, next to the received figures, which do not change); and three options of *Settings → Pages & features*, each off until the user turns it on: **payment status on each PO**, **invoices to check** (overdue, due in the next 14 days, without PO) and **payment delays by supplier**. They share one read of the table, never one per PO; nothing is read for an option that is off. The invoices read are kept on this device: all those of the last read, and earlier fiscal years up to 3 years and 5,000 invoices, so that a year the table no longer shows stays, marked as last seen then. An invoice the table does not list is said *not in VDoc's list*, never *unpaid*.

## VDoc labels: how its pages are read (1.81)

PO Boost reads VDoc's purchase order pages by their labels (a list's column names, a document's section titles and field labels), never by position or style. Its defaults are the labels a VDoc purchase order application was observed to write. If your forms name them otherwise, the optional `vdoc.labels` object gives your words, only for those that differ:

```json
{
  "vdoc": {
    "url": "https://vdoc.example.com",
    "labels": { "list.costCenter": "Centre de coût", "doc.lines": "Lignes de la commande" }
  }
}
```

Each value is a text of 120 characters at most, never empty; a key PO Boost does not know is ignored. Each is matched as VDoc writes it (a section title also with its accents written as HTML entities, `&eacute;`); a budget table's column (`budget.*`) once named is the column of exactly that name (accents and case aside), where by default *Budget* is the column of that name and the others the columns whose names hold the word (*used* in any case). Added on top, `vdoc.labels` replaces the labels in use as a whole. *Settings & help → Organization* shows them (*VDoc labels*), with their source.

| Key | Default |
|---|---|
| `list.poNumber` | N° de commande |
| `list.company` | Société |
| `list.nature` | Type_Demande |
| `list.service` | Service |
| `list.creator` | Créateur de la commande |
| `list.directReport` | Direct Report |
| `list.costCenter` | Cost Center |
| `list.project` | Projet |
| `list.supplier` | Fournisseur |
| `list.amountEur` | Montant HT Commandé en EUR |
| `list.amount` | Montant HT Commandé |
| `list.currency` | Devise |
| `list.date` | Date Commande |
| `list.state` | Etat |
| `list.waitingFor` | Intervenants en attente |
| `list.approver1` | Valideur N1 |
| `list.approver2` | Valideur N2 |
| `list.approver3` | Valideur N3 |
| `list.pdf` | Image |
| `list.all` | Tous |
| `tasks.poNumber` | N° de commande |
| `tasks.order` | No de Commande |
| `tasks.title` | Titre |
| `tasks.step` | Etape à traiter |
| `tasks.assignee` | A traiter par |
| `tasks.since` | A traiter depuis |
| `title.order` | Commande No |
| `doc.details` | Détail de la commande |
| `doc.poNumber` | N° de commande |
| `doc.state` | Etat du document |
| `doc.company` | Société |
| `doc.amountEur` | Montant de la commande EUR |
| `doc.nature` | Nature |
| `doc.service` | Service |
| `doc.supplier` | Fournisseur |
| `doc.creator` | Créateur de la commande |
| `doc.deliveryAddress` | Adresse de livraison |
| `doc.date` | Date de la commande |
| `doc.supplierEmail` | Email fournisseur |
| `doc.approver` | Valideur Niveau |
| `doc.approverComments` | Commentaires Valideur Niveau |
| `doc.lines` | Détail des lignes de commande |
| `doc.annexes` | Documents Annexes |
| `doc.budgetGlobal` | Budget Global |
| `doc.budgetCategories` | Avancement budgétaire par catégorie |
| `budget.budget` | Budget |
| `budget.committed` | Committed |
| `budget.used` | used |
| `budget.available` | Available |

## Invoices: the service their files open in (1.81)

Talentia holds an invoice's file as a link to the service the invoice was captured in, not as the file. PO Boost opens such a link (**Open in …** under a receipt) only when the optional `invoiceLinks` section (format 2) names that service; without it, no invoice link opens and each invoice says **In Talentia**. Nothing of any service is built in. For example, for invoices captured in Yooz:

```json
{
  "version": 2,
  "invoiceLinks": [
    { "name": "Yooz", "hosts": ["*.getyooz.com"], "pathPrefix": "/yooz/v1/core/document/viewFile/" }
  ]
}
```

| Field | Meaning |
|---|---|
| `name` | The service's name as the button says it (*Open in Yooz*), 40 characters at most. |
| `hosts` | Its sites, 1 to 10: plain host names (`invoices.example.com`), or `*.example.com` for any name **under** example.com (never example.com itself). Never Talentia's or VDoc's. |
| `pathPrefix` | The path of its documents: a link opens only if it is `https://` on one of `hosts`, with no port, sign-in, query or fragment, and its path is `pathPrefix` followed by one document name (letters, digits, `. _ ~ + = -`). Never a path of Talentia's applications. |

At most 5 services. Added on top, `invoiceLinks` replaces the list in use as a whole; any change of it is a sensitive change. *Settings & help → Organization* shows them (*Invoice links*), with the source they came from. PO Boost asks for no access to these sites: the link opens in a new tab, as a link would, and the service asks you to sign in if it needs to.

## Article guide: budget categories of the articles (1.88)

An organization's controlling team may publish which budget heading each Talentia article (a PO line's *Item*, `fkArticle`) is for, so that people choose the right article when they create a PO. The optional `articleGuide` section (format 2) holds it:

```json
{
  "version": 2,
  "articleGuide": {
    "title": "Budget categories 2027",
    "source": "Controlling, mapping v1",
    "companies": ["999001"],
    "articles": [
      { "article": "TEST-ARTICLE", "category": "TEST-CAT-01", "heading": "7.1 Fees, IT", "description": "IT services by external providers." }
    ]
  }
}
```

| Field | Meaning |
|---|---|
| `title` | Optional, 80 characters at most: the guide's name, as *Budget categories* shows it. |
| `source` | Optional, 120 characters at most: where it comes from (a team, a version). |
| `companies` | Optional, 200 company codes at most: the companies it is for. None means all. |
| `articles` | 1 to 2,000 rows, each: |
| `articles[].article` | The Talentia article code (letters, digits and `_ . / : -`, as a list's item code). Once only: two rows of the same code (case and outer spaces aside) refuse the file. |
| `articles[].heading` | The budget heading, 1 to 120 characters of plain text. |
| `articles[].category` | Optional: the category's code, 1 to 20 letters, digits, `.`, `_` or `-`; empty or missing for none. |
| `articles[].description` | Optional, 500 characters at most of plain text: what the heading covers. |

Other keys are ignored. Anything else wrong refuses the file, saying where (`articleGuide.articles[3].heading`, say). The guide is kept apart from `lineLists`: the two meet by article code only when shown.

For the companies it is for, a PO line's *Item* list shows each article's heading and category beside it (its description on hover and when the article is highlighted), and finds an article by its heading, category or description too; the chosen article's heading shows under it, its description one click away. *Budget categories* (beside the item, and in *Finance → Budgets*' header) lists every article by heading, searchable, with the guide's title and source. An article the guide does not name, a company it is not for, and settings without a guide look as before. *Settings & help → Organization* says what the guide is (its title, number of articles, source and companies). Added on top, `articleGuide` replaces the guide in use as a whole. It is organization data: *Sync between my computers* never carries it.

## Attributes of POs (1.97)

The optional `attributes` section (format 2) is the common list of facts people can set on purchase orders: the period covered, the team, the project… Values are written in each PO's texts in Talentia ([how](po-attributes.md)). Without the section, users can still add attributes of their own.

```json
{
  "version": 2,
  "attributes": {
    "list": [
      {
        "key": "purchase-type", "name": { "en": "Type of purchase", "fr": "Type d'achat" }, "kind": "list",
        "values": [
          { "value": "Licences", "en": "Licenses", "words": ["licence", "subscription"] },
          { "value": "Consulting", "fr": "Conseil", "words": ["audit"] },
          "Hardware"
        ]
      },
      { "key": "period", "name": { "en": "Period covered", "fr": "Période couverte" }, "kind": "period" },
      { "key": "project", "name": { "en": "Project", "fr": "Projet" }, "kind": "list", "multiple": true, "allowOther": true, "values": ["PRJ-00001"] },
      { "key": "contract", "name": { "en": "Contract reference", "fr": "Référence du contrat" }, "kind": "text", "suggest": { "pattern": "\\bCT-\\d{4}\\b" } }
    ]
  }
}
```

| Field | Meaning |
|---|---|
| `list` | 1 to 40 attributes, shown in this order. |
| `list[].key` | What Talentia's texts name it by: 1 to 32 lower-case letters, digits and dashes. **Never change it once POs use it.** Not `budget`, and not starting with `x-` (kept for the attributes users add). |
| `list[].name` | Its name, 40 characters at most: one text, or `{ "en", "fr" }`. Names can change at any time. |
| `list[].kind` | `list`, `text`, `number`, `date`, `period`, `person` or `yesno`. |
| `list[].help` | Optional, 200 characters at most (one text, or `{ "en", "fr" }`): shown under the field. |
| `list[].values` | For a `list`: 300 values at most, each a text of 80 characters at most without a semicolon, or `{ "value", "en", "fr", "words", "pattern" }`. `value` is what Talentia keeps, `en` and `fr` what PO Boost shows. |
| `list[].multiple` | For a `list`: `true` when a PO can have several values. |
| `list[].allowOther` | For a `list`: `true` when a value outside the list can be typed. |
| `list[].suggest` | Whether values are suggested from the POs' descriptions: `true` or `false` (`true` unless said for a `list` and a `period`). For a `text`, `{ "pattern": … }`, a regular expression: what it finds is suggested. |
| `values[].words`, `values[].pattern` | What suggests this value, besides the value itself: up to 20 words, or a regular expression. |

Suggestions are only proposals: the user checks them before anything is saved, and a value already on a PO always stays.

The **Budget ID** needs no entry here. It shows among a PO's attributes when budget lines are in use ([Budgets](#budgets-budget-line-ids-on-po-lines-180)).

A value or an attribute removed from the settings stays on the POs that hold it. Anything wrong refuses the file, saying where (`attributes.list[2].key`, say). Added on top, `attributes` replaces the list in use as a whole.

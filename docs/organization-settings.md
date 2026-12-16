# Organization settings: sources, layers and updates

PO Boost works from one set of **organization settings** (the format: [README](../README.md#organization-settings), a complete example: [`organization-settings.sample.json`](organization-settings.sample.json), services and the companion: [companion.md](companion.md)). Since PO Boost 1.74 those settings may be made of several **sources**: a base, and settings added on top of it.

## Where settings come from

At first start, and from *Settings & help → Organization → Add or replace settings…*, the setup asks in three steps:

1. **Start**: *My organization gave me settings* (recommended), *Try with made-up data* (the demo) or *Set it up myself* (the addresses typed in). From Settings & help, with settings in use, it first asks **Add on top** (the default) or **Replace all**.
2. **Settings**: a **file**, a **link** or **pasted text** (512 KB at most each), one at a time; or the addresses typed in.
3. **Check**: a summary of what will be used, every value below it, what would change marked (sensitive changes in red), then **Start** (first start), **Apply** or **Keep current** (Settings & help).

Nothing is used before step 3 is confirmed, and the browser is asked for the Talentia and VDoc addresses only then.

## Settings in layers

**Replace all** makes the settings read the new base, alone. **Add on top** merges the added settings into the settings in use by these rules, in order (the base first, then each addition):

| Part | Rule |
|---|---|
| `name`, `revision`, `invoiceLinks` (1.81) | Replaced as a whole when the added settings give them. |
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

`companies`: none listed means all the companies you use in PO Boost (no restriction), shown *All your companies*; otherwise *N companies*, their codes on hover. `suppliers`: none listed means no supplier, **nothing shared** (data minimisation), shown *No supplier: nothing shared*; otherwise *N suppliers*. The companion snapshot follows the same rule.

### Sensitive changes

Shown in red in the review, counted above it, before anything is used: Talentia's and VDoc's addresses (`talentia.url`, `vdoc.url`), a service's `origin`, `auth` and `scope` (and a service added), the companion's `url`, `auth` and `scope`, and (1.81) the sites and paths of `invoiceLinks`.

### Sources

The settings in use remember their sources, in this browser only: `{ id, kind: file | link | paste | manual | demo | service, label, url (a link's, or a service's path), service (a service's id), role: base | added, at }`, and which source set each value (each Talentia, VDoc, receipts and companion field, each starter list, each service). *Settings & help → Organization* lists them (**Made of**, numbered, each with its date in `yyyy-MM-dd` and whether it can be checked for updates, as the setup's summary does), says beside each part which file or link it came from once there are several, and *Settings & help → Organization → Services* names the source of each service's values. **Export the settings file** writes the result as one file, without its sources.

## Updates

**Check for updates** (*Settings & help → Organization*, shown when a source is a link or a service's page) reads every link again, in order (the base, then those added), the browser asked once for their sites, never through a redirect, never a page of Talentia's or VDoc's applications. The merged result is shown in **one** review (Apply / Keep current); a link that cannot be read is named and keeps its last settings. Settings a service gave from its page (1.75, `refreshSettings`: source *{service}'s page*) are read again through that service's signed-in tab, never anonymously; a service not connected then is named and keeps its last settings. A file or pasted text cannot be read again: add it again to update it. Nothing is read in the background: only when the user clicks.

## Receipts: a reason for a lowered quantity (1.76)

`receipts.askReason` (`true` or `false`, optional, `false` unless said) decides whether a quantity lowered in a receipt plan's review asks why (*partial*, *correction*, *advance*). Without it, receiving less than was validated is routine: no warning, no question, the rest stays to receive, and the acknowledgment sent to the service says `partial`. It is read, merged field by field and shown with its source as the other receipt defaults (*Reason for a lowered quantity: Asked / Not asked*).

`receipts.dayRateRange` (optional, since 1.81) is `{ "min": 150, "max": 2500 }` by default: a line without a unit, with a quantity above 1 and a unit price in that range, is taken to be priced per day (its days count as days in receipt plans and snapshots). Two numbers above 0, `min` below `max`; shown as *Day rate of a line without a unit*.

## Budgets: budget line IDs on PO lines (1.80)

*Budgets* (views/budgets.js) groups the POs VDoc's ledger counts by the **budget line ID** written on their lines in Talentia (*Référence externe*, `referenceExterne`). The optional `budgets` section (format 2) tells PO Boost how the organization writes those IDs:

```json
{
  "version": 2,
  "budgets": {
    "lineRef": { "pattern": "^BL-\\d{5}$", "searchLabels": true },
    "vdoc": { "app": "budget-follow-up-0" }
  }
}
```

| Field | Meaning |
|---|---|
| `lineRef.pattern` | A regular expression (200 characters at most) that a whole *Référence externe* matches: `BL-00006`. A reference holding one (`see BL-00007`) gives it too. Without a pattern, any non-empty *Référence externe* is a budget line ID as it is (an item's name there would be one: set a pattern). |
| `lineRef.searchLabels` | `true`: when a line's *Référence externe* has none, its label is searched, then its PO's description, for the `pattern`'s IDs (only with a `pattern`: PO Boost assumes no shape of its own). `false` unless said. |
| `vdoc.app` (1.87) | Your VDoc budget application's name, as in its address (`…/vdoc/easysite/workplace/applications/budget-follow-up-0/index`): letters, digits, `.`, `_`, `-`, 80 at most, never the purchase order application (`vdoc.ordersApp`). With it, users are not asked for their consultation's link: **Update from VDoc** reads that application's list of the user's saved consultations (one GET, on VDoc's own address), uses the only one there, or lets the user choose among several by title; none listed, or the list not read, the link is asked for, saying why. One value serves everyone: each user's consultations are their own. |
| `vdoc.scope` | Only if your budget consultation's page does not say where VDoc keeps its tables: their scope, `uril://vdoc/workflowContainer/…`. |
| `vdoc.ledger`, `vdoc.categories`, `vdoc.chart` | Only if your *Suivi budgétaire* names its tables otherwise: the year's ledger (*Tableau Budget*), the budget by category (*Cumul par rubrique*) and the cost centre's chart (*Select BAR CHART*). |

Each field is optional and checked (a pattern that is not a regular expression, a scope that is not VDoc's, a section without `"version": 2`: refused, saying why). Added on top, `lineRef` and `vdoc` each replace the ones in use as a whole. *Settings & help → Organization* shows them (*Budgets*: the pattern, whether labels are searched, the budget application, the scope and tables when set), with the source they came from. Nothing in them is ever sent: they only say how to read what Talentia and VDoc show the user.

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
| `doc.budgetGlobal` | Budget Global |
| `doc.budgetCategories` | Avancement budgétaire par catégorie |
| `budget.budget` | Budget |
| `budget.committed` | Committed |
| `budget.used` | used |
| `budget.available` | Available |

The budget consultation's tables have their own names (`budgets.vdoc.ledger`, `categories`, `chart`, above), by default *Tableau Budget*, *Cumul par rubrique* and *Select BAR CHART*.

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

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
| `name`, `revision` | Replaced when the added settings give them. |
| `talentia`, `vdoc`, `receipts` | Field by field: only the fields the added settings give replace those in use (`talentia.signInName` alone, say). |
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

Shown in red in the review, counted above it, before anything is used: Talentia's and VDoc's addresses (`talentia.url`, `vdoc.url`), a service's `origin`, `auth` and `scope` (and a service added), the companion's `url`, `auth` and `scope`.

### Sources

The settings in use remember their sources, in this browser only: `{ id, kind: file | link | paste | manual | demo | service, label, url (a link's, or a service's path), service (a service's id), role: base | added, at }`, and which source set each value (each Talentia, VDoc, receipts and companion field, each starter list, each service). *Settings & help → Organization* lists them (**Made of**, numbered, each with its date in `yyyy-MM-dd` and whether it can be checked for updates, as the setup's summary does), says beside each part which file or link it came from once there are several, and *Settings & help → Organization → Services* names the source of each service's values. **Export the settings file** writes the result as one file, without its sources.

## Updates

**Check for updates** (*Settings & help → Organization*, shown when a source is a link or a service's page) reads every link again, in order (the base, then those added), the browser asked once for their sites, never through a redirect, never a page of Talentia's or VDoc's applications. The merged result is shown in **one** review (Apply / Keep current); a link that cannot be read is named and keeps its last settings. Settings a service gave from its page (1.75, `refreshSettings`: source *{service}'s page*) are read again through that service's signed-in tab, never anonymously; a service not connected then is named and keeps its last settings. A file or pasted text cannot be read again: add it again to update it. Nothing is read in the background: only when the user clicks.

## Receipts: a reason for a lowered quantity (1.76)

`receipts.askReason` (`true` or `false`, optional, `false` unless said) decides whether a quantity lowered in a receipt plan's review asks why (*partial*, *correction*, *advance*). Without it, receiving less than was validated is routine: no warning, no question, the rest stays to receive, and the acknowledgment sent to the service says `partial`. It is read, merged field by field and shown with its source as the other receipt defaults (*Reason for a lowered quantity: Asked / Not asked*).

## Budgets: budget line IDs on PO lines (1.80)

*Budgets* (views/budgets.js) groups the POs VDoc's ledger counts by the **budget line ID** written on their lines in Talentia (*Référence externe*, `referenceExterne`). The optional `budgets` section (format 2) tells PO Boost how the organization writes those IDs:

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
| `lineRef.pattern` | A regular expression (200 characters at most) that a whole *Référence externe* matches: `BL-00006`. A reference holding one (`see BL-00007`) gives it too. Without a pattern, any non-empty *Référence externe* is a budget line ID as it is (an item's name there would be one: set a pattern). |
| `lineRef.searchLabels` | `true`: when a line's *Référence externe* has none, its label is searched, then its PO's description, for the `pattern`'s IDs (only with a `pattern`: PO Boost assumes no shape of its own). `false` unless said. |
| `vdoc.scope` | Only if your budget consultation's page does not say where VDoc keeps its tables: their scope, `uril://vdoc/workflowContainer/…`. |
| `vdoc.ledger`, `vdoc.categories`, `vdoc.chart` | Only if your *Suivi budgétaire* names its tables otherwise: the year's ledger (*Tableau Budget*), the budget by category (*Cumul par rubrique*) and the cost centre's chart (*Select BAR CHART*). |

Each field is optional and checked (a pattern that is not a regular expression, a scope that is not VDoc's, a section without `"version": 2`: refused, saying why). Added on top, `lineRef` and `vdoc` each replace the ones in use as a whole. *Settings & help → Organization* shows them (*Budgets*: the pattern, whether labels are searched, the scope and tables when set), with the source they came from. Nothing in them is ever sent: they only say how to read what Talentia and VDoc show the user.

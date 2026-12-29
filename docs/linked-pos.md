# Linked POs: the text in Talentia

PO Boost 1.70 links purchase orders to one another: a PO renewed, replaced or split (its **next** POs), and the POs it continues (its **previous** POs), many to many. Each link is written on both POs, as one text of each PO in Talentia (*Textes*), the same way PO Boost writes a PO's owner. Colleagues read it in Talentia; PO Boost reads it back on every PO page and in its background read of owners.

## Format

Title: `PO Boost · Commandes liées / Linked POs` (one per PO). Text, five lines (line breaks as Talentia keeps them):

```
Précédente(s) / Previous : 97001, 96990 (999002)
Suivante(s) / Next : 97010
Défini par / Set by : John DOE (jdoe), 2026-12-11
Géré par PO Boost : modifiez-le depuis PO Boost. / Managed by PO Boost: change it from PO Boost.
[PO Boost links v1 · <signature>]
```

- Each side lists PO numbers, sorted, separated by commas; a PO of another company than the text's own PO is followed by its company code in brackets. An empty side is `—`.
- *Set by*: who last changed the links (name and Talentia code) and the day, as `yyyy-MM-dd`.
- 20 POs on each side at most; the text stays within Talentia's 1,000 characters (line breaks counted as two).
- The signature: HMAC-SHA256 with a key built into PO Boost, over the PO (company, number), both sides, who set it and the day; 18 bytes, base64url. PO Boost's code is public, and so is the key: the signature tells a text PO Boost wrote from one edited by hand or copied to another PO; it does not prove who wrote it. A text that fails it is shown as *edited outside PO Boost* and never counted as written by PO Boost.
- A line added by hand, before or after PO Boost's own, also makes the text unverified. PO Boost shows that line and replaces the text only when the user agrees. The same goes for owner texts.
- A write whose answer was lost is never sent again by itself: PO Boost only reads the PO again, and the user decides whether to send it again.

## Both sides

Linking A before B writes *Next: B* on A and *Previous: A* on B. Talentia keeps texts only once a PO is approved (and a user may lack the right to change a PO's texts): a side that cannot be written yet waits in the browser that made the link, and is written once it can (after Talentia's lists are read, or when the PO's page opens), each PO's texts read before and after, one change per PO at a time across tabs. Until then, the link shows as *Linked here, not yet written in Talentia* there, and as *Only PO A says so* elsewhere.

Removing a link removes it from both texts; a text left with no link is deleted.

## In the companion snapshot

The companion snapshot (`exportSchema` 1.2, [companion.md](companion.md)) carries each PO's links: `{ po, company, relation, verified, pending }`, and who set them (`linksSetBy`, a login) and when (`linksSetOn`).

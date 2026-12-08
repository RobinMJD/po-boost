# Security

## Reporting a vulnerability

Please report security issues privately, through GitHub's **Report a vulnerability** (the repository's *Security* tab), rather than in a public issue. Include the PO Boost version, the browser, and the steps to reproduce. Never include passwords, session cookies, tokens, HAR captures or real purchase-order data.

## Design

- PO Boost has no server of its own. It talks only to the Talentia Finance and VDoc addresses of the organization settings the user confirmed, through the user's own session; the browser grants access to those addresses only, each one site (a plain host, never a wildcard).
- Every write of the user's to Talentia (a purchase order, a receipt, a receipt's cancellation, a file attached to a purchase order, a shared note) happens only after the user confirms it, is never repeated blindly, and is checked on Talentia's own lists afterwards.
- A few reads change Talentia's state, as its own pages do when opened, and are done without asking; none enters or saves anything:
  - Talentia says a purchase order is locked only when its receipt page (*Réception partielle*) opens, and opening that page locks it until it is left. To check again a purchase order Talentia said was locked, PO Boost opens that page by itself (when Talentia's list is read and when the purchase order's page opens, at most every 2 minutes) and leaves it at once with *Abandonner*.
  - When Talentia offers no read-only view of an approved purchase order (never observed), its lines are read from that receipt page (for a copy, *Renew*, *Like last time*, an export or a receipt), left the same way.
  - At start, a receipt page that a PO Boost tab left open (closed abruptly) is left with *Abandonner*, only when Talentia's session is shown to be the one that opened it, so that the purchase order is not locked for a day.
  - Reading a purchase order's lines or shared notes opens its view (*Visualiser*), after which Talentia keeps the purchase order's texts (its shared notes) in that view's working copy; PO Boost and Talentia's pages read them there.
- The extension pages run under a strict content security policy (scripts and styles from the package only, Trusted Types); no remote code.
- The network rules change only the Origin and Referer of PO Boost's own requests to the organization's Talentia and VDoc paths (VDoc's: reads only).
- A settings link is read only when the user loads it, without following a redirect, and never from a page of Talentia's or VDoc's applications, on any site: some of their reads (GET) change data.
- Backups are encrypted with the user's password (AES-256-GCM) and never imported in clear.
- `npm run package` refuses a release that breaks any of these rules (see the README's *Release And Store Packaging*).

## Known limitations

- PO Boost's reads from Talentia (GET) follow the redirects Talentia answers with, as its pages need: a browser does not let an extension see where a redirect leads before following it. A compromised Talentia server could thus send a read on to the organization's VDoc, with the user's VDoc session; PO Boost discards that answer. Writes never follow a redirect.

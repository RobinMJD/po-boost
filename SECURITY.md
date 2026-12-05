# Security

## Reporting a vulnerability

Please report security issues privately, through GitHub's **Report a vulnerability** (the repository's *Security* tab), rather than in a public issue. Include the PO Boost version, the browser, and the steps to reproduce. Never include passwords, session cookies, tokens, HAR captures or real purchase-order data.

## Design

- PO Boost has no server of its own. It talks only to the Talentia Finance and VDoc addresses of the organization settings the user confirmed, through the user's own session; the browser grants access to those addresses only.
- Every write to Talentia happens after the user confirms it, is never repeated blindly, and is checked on Talentia's own lists afterwards.
- The extension pages run under a strict content security policy (scripts and styles from the package only, Trusted Types); no remote code.
- The network rules change only the Origin and Referer of PO Boost's own requests to the organization's Talentia and VDoc paths.
- Backups are encrypted with the user's password (AES-256-GCM) and never imported in clear.
- `npm run package` refuses a release that breaks any of these rules (see the README's *Release And Store Packaging*).

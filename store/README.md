# Browser Store Materials

This folder is the tracked source of truth for the Microsoft Edge Add-ons listing of PO Boost.

- `listing.en-US.md` and `listing.fr-FR.md` hold the listing copy, links, category, permission justifications, privacy disclosures and reviewer guidance.
- `certification-notes.txt` is the text for Partner Center's **Notes for certification**. Keep its steps aligned with the submitted UI.
- `assets/en/` and `assets/fr/` hold, per language, the six 1280 × 800 screenshots the store takes, the 440 × 280 small promotional tile and the 1400 × 560 large one; `assets/logo-300.png` is the 300 × 300 store logo and `assets/icon-128.png` the store icon.
- `npm run store-assets` (from `dev/`) regenerates every image from the built-in demo data, deterministically. Run it after UI changes that affect the store or README images.
- `npm run package` (from `dev/`) writes the upload archive to `dist/`, ignored by Git: tagged GitHub releases carry the same verified archive.

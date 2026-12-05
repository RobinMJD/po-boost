# Release notes

Each GitHub release uses the reviewed Markdown file named after its tag, for example `v1.64.0.md`. The release title is `PO Boost vX.Y.Z`, and the release attaches `po-boost-X.Y.Z.zip`, the same archive the stores receive.

Use the same structure for each release:

```markdown
Changes since [vPREVIOUS](https://github.com/RobinMJD/po-boost/releases/tag/vPREVIOUS).

## Changelog

- Describe the concrete behavior added, changed, or fixed.

## Validation

- Include only checks actually completed for this release.

## Package

- `po-boost-X.Y.Z.zip`, SHA-256 `…`

## Links

[Compare changes](https://github.com/RobinMJD/po-boost/compare/vPREVIOUS...vCURRENT)
```

Keep changes concise and useful to users. Use synthetic examples only: never a real organization, person, purchase order, amount, address or capture.

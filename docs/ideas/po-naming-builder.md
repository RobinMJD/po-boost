# PO naming builder (on hold)

**Status:** on hold since 2026-12-28, nothing built. It can be reopened. Shared PO attributes were chosen instead: they hold the same information without depending on a 50-character title.

## What it would do

When someone creates a PO, a short wizard asks what it is for, then asks the questions for that type of purchase. From the answers it writes the PO's title, and one title per line when the PO covers several years or several people. Everyone's POs are then named the same way.

The types, questions, lists and formats come from the organization settings. Without them there is no wizard, and the user is told that the settings are not loaded.

## Rules for every title

- 50 characters at most (`LIMITS.description` and `LIMITS.lineDescription` in `extension/lib/model.js`).
- The most important part comes first and the period always comes last, with ` - ` between parts.
- One language for every title, set by the organization, whatever language the user works in.
- When a title is too long, a whole part is left out, in the order the type gives, and the user is told which one. A word is never cut. If the required parts alone are too long, the user is asked for a shorter value.
- Lines use the same parts as the title. On a PO over several years, each line ends with its own year.
- People are written `J. Smith`. A last name typed all in capitals or all in lower case is corrected; `McDonald` stays as typed.
- The supplier, an older PO number and the budget line ID stay out of the title. Talentia has a supplier field, and the budget line ID goes in the line's *Référence externe*.
- The user is warned when another PO already has the same title.
- The user sees the result while answering and can still edit it.

## Periods

The user picks a start and an end, and PO Boost writes the period, so each one has a single spelling.

| Period | Written |
|---|---|
| One full year | `2027` |
| Several years | `2027-2029` |
| One quarter | `Q4 2026` |
| Half a year | `H1 2027` |
| Several quarters | `Q2-Q3 2026` |
| Quarters over two years | `Q4 2026-Q1 2027` |
| One month | `Sep 2026` |
| Several months | `Feb-Mar 2026` |
| Months over two years | `Sep 2026-Mar 2027` |
| One day (events) | `5 Nov 2026` |

Licenses always use years: May 2026 to May 2029 is `2026-2029`, with four lines.

## Types of purchase

| Type | Questions | Title | Left out first |
|---|---|---|---|
| Consultant | First and last name, role, project (optional), months, several people? | Name - Role - Project - Period | Project, then role |
| License or subscription | Product, kind (licenses, subscription, maintenance), detail (optional), years | Product and kind - Detail - Years | Detail |
| Project, audit or study | Kind, subject, months | Kind - Subject - Period | Nothing |
| Managed service or support | Service, kind (service, support), detail (optional), months | Service and kind - Detail - Period | Detail |
| Event | Kind, topic, month or day | Kind - Topic - Month or day | Nothing |
| Training | Course, who attends, month | Training and course - Name - Month | Nothing |
| Usage or overage | Product, entity (optional), months | Product and usage - Entity - Period | Entity |
| Equipment | Item, for whom (optional), month | Item - For whom - Month | For whom |
| Other | Subject, months | Subject - Period | Nothing |

With several people on one PO, the title gives the mission and each line names one person.

## Examples

| Type | Title | Lines |
|---|---|---|
| Consultant | `J. Smith - Network Expert - Q4 2026` | One line, same text |
| Consultant, over two years | `J. Smith - Sep 2026-Mar 2027` | `J. Smith - 2026`, `J. Smith - 2027` |
| Several consultants | `Support analysts - Q4 2026` | `J. Smith - Analyst - Q4 2026`, `A. Jones - Analyst - Q4 2026` |
| License | `ACME licenses - 2027-2029` | `ACME licenses - 2027`, `ACME licenses - 2028`, `ACME licenses - 2029` |
| Event | `Seminar - Finance team - Jun 2026` | One line, same text |

## If it is reopened

- Settings: a new optional `naming` section in the organization settings (format 2), checked, merged, exported and documented like the others (`extension/lib/org-config.js`, `extension/lib/org-merge.js`, `docs/organization-settings.md`).
- Lines: `linesSplit: 'year'` and `budgetYear` already exist in `extension/lib/model.js`, and already put the year at the start of the line's reference. The builder would only write the line descriptions.
- Entry point: beside the description in `extension/views/new-po.js`.
- PO attributes could supply the answers (type, period, project), so the user would not type them twice.
- Still to decide: whether a team or a budget line ID may be an optional part of the title.

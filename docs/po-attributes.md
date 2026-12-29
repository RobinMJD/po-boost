# Attributes of POs: the texts in Talentia

PO Boost 1.97 keeps facts about a purchase order (the period it covers, the team, the project…) as **attributes**. Their values are written in the PO's texts in Talentia (*Textes*), the way PO Boost writes a PO's owner and linked POs, so that every PO Boost user sees them and anyone can read them in Talentia.

Which attributes are offered comes from the organization settings ([`attributes`](organization-settings.md#attributes-of-pos-197)) and from each user's own. A value on a PO carries its attribute's name and kind, so a colleague without the definition still sees it.

The **Budget ID** is shown among the attributes but is not one: it stays on the PO's lines and in Budgets, and is never copied into these texts.

## Format

Title: `PO Boost · Attributs / Attributes`. Text, one attribute per line:

```
Type d'achat / Type of purchase [purchase-type, list] : Licences
Period [period, period] : 2026 Q4 - 2027 Q1
OK [x-ok, yesno] : Oui / Yes
Défini par / Set by : John SMITH (jsmith), 2026-12-28
Géré par PO Boost : modifiez-les depuis PO Boost. / Managed by PO Boost: change them from PO Boost.
[PO Boost attributes v1 · 1/1 · my7o6vnbw6w · <signature>]
```

- A line is `Name in French / Name in English [key, kind] : value`; a name that is the same in both languages is written once. Keys of attributes added by a user start with `x-`.
- *Set by*: who last changed the attributes (name and Talentia code) and the day, as `yyyy-MM-dd`.
- The last line: the part and how many there are (`1/1`), the set's id (when it was written, plus random characters), and the signature.
- The signature: HMAC-SHA256 with a key built into PO Boost, over the PO (company, number) and everything the text says; 18 bytes, base64url. PO Boost's code is public, and so is the key: it tells a text PO Boost wrote from one edited by hand or copied to another PO. It does not prove who wrote it. A line added by hand, before or after PO Boost's own, also makes it unverified: that line is shown, and the text is replaced only when the user agrees.

### Values

| Kind | Written as |
|---|---|
| `list` | The value, or several separated by `; ` |
| `text` | One line, 200 characters at most |
| `number` | `1234.5` |
| `date` | `2026-09-30` |
| `period` | One spelling per period, the year first, whatever the language: `2027`, `2027 - 2029`, `2026 Q4 - 2027 Q1`, `2027 Q1 - 2027 Q3`, `2027 H1`, `2026 Sep - 2027 Mar`, `2026 Nov`. It is always two whole months, a first and a last, which it is sorted and filtered by. |
| `person` | `First LAST (login)`, or a name alone |
| `yesno` | `Oui / Yes` or `Non / No` |

PO Boost shows a period in the user's language (*2026 T4*, *2027 S1* in French), a range as its first period above its last one, or on one line where only one fits (*2026 Q4 → 2027 Q1*). Files get the spelling above; in a CSV, the space of a single month (*2026 Nov*) is a no-break one, so that Excel does not turn it into a date. When it reads a period, typed, in a file or in a PO's text, PO Boost also takes other spellings, in English and French (`Q4 2026-Q1 2027`, `T4 2026`, `sept. 2026 à mars 2027`, `2026-09 - 2027-03`), and treats them as the same period.

### Several texts

Talentia's texts hold 1,000 characters (a line break counts as two). When one text is not enough, PO Boost writes as many as needed, numbered `1/2`, `2/2`, with the same set id. An attribute is never split between two texts. A PO holds 40 attributes at most.

A new set is written whole beside the one before it, read back, and only then is the older one deleted. The newest whole set counts, so a write cut short leaves the values as they were. When a part of the only set is missing, PO Boost says the attributes are **incomplete**; it never shows what is missing as empty.

A text that fails its signature is **not verified**: its values are not shown nor used. Setting the attributes again from the PO's page replaces it, once the user has ticked that they agree.

## Filtering by attribute

**Advanced filters**, on Purchase orders, has every attribute, with the choices of its kind:

| Kind | Choices |
|---|---|
| `list` | any of, none of, all of (when it takes several values), contains, does not contain, a pattern |
| `person` | the same but all of, with **Me** |
| `text` | contains, does not contain, exactly, starts with, a pattern |
| `number` | between, equals, is not, at least, at most |
| `date` | between, on, on or after, on or before; today, this week, month, quarter, year or fiscal year, last or next days, past, future |
| `period` | includes, includes all of, does not include any of, within, starts in, ends in, exactly, ends before, starts after; running now, finished, not started; within one calendar year or over several |
| `yesno` | yes, no, not set |

All have *empty* and *filled in*, then *not read yet* and *not verified*. A PO not read yet or not verified is never counted as empty, and only its own choice shows it. Periods are compared by their months, whatever the spelling: `2026 Q4` and `2026 Oct - 2026 Dec` are the same. See the [user guide](user-guide.md) for each choice, and for patterns.

## Two people changing the same PO

Talentia cannot lock a text. PO Boost does this for every change:

1. It reads the PO's texts again just before writing, and compares them with what the user saw.
2. Changes to **different** attributes are both kept.
3. When someone changed the **same** attribute, that one is not written. PO Boost shows both values, and the value before, and asks which to keep.
4. It reads the texts again after writing. A set someone else wrote in between is merged the same way, and the user is told when the PO does not hold what was saved.

**A very small gap remains**: two people whose changes reach Talentia in the same instant, each reading the texts before the other's arrive. The later one then counts, and the values of the other can be lost.

One change per PO at a time, across tabs. A write Talentia did not answer clearly (an *unknown* outcome) is kept, said, and never sent again by itself.

## Values that wait

Talentia accepts texts only on approved POs, and a user may lack the right to change them. Values that cannot be written yet wait in the browser that set them, marked with a clock, seen by that user only:

| Why | What PO Boost does |
|---|---|
| The PO is in approval | Written once it is approved, when PO Boost next reads Talentia's lists or the PO |
| Talentia could not be reached | Tried again when PO Boost reads the PO |
| Talentia refused (often a missing right) | Said on the PO. Tried again after a day, or with **Try again** |
| Someone changed the same attribute | Waits for the user's choice |
| Talentia did not answer clearly | Waits for the user to check the PO |

## Reading

Talentia gives texts one PO at a time. PO Boost picks up attributes whenever it reads a PO's texts (its page, the background read of owners). **Read them…** reads the rest in the background after a warning. A PO not read yet is shown as *not read yet* everywhere, exports included, never as empty.

The companion snapshot does not carry attributes.

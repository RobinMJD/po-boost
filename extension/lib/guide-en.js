// The Guide's English text (1.78, views/guide.js): chapters → sections → blocks, and the diagrams' words. Generic: nothing
// of an organization; what depends on it comes from its settings as the page opens ({placeholders}, lib/guide.js
// guideFacts). Every statement matches what PO Boost does and what was observed in Talentia; what was not observed is not
// claimed. lib/guide-fr.js holds the same shapes in French (checked by dev/tests/unit/guide.test.mjs).
// Blocks: ['p', text] · ['steps', [text]] · ['list', [text]] · ['tip', text] · ['warn', text] · ['risk', text] ·
// ['table', { head: [text], rows: [[text]] }] · ['diagram', id] · ['do', target] · ['services', [blocks]] ·
// ['noServices', [blocks]]. Texts take **bold** and {placeholders}.

export const UI = Object.freeze({
  title: 'Guide',
  subtitle: 'Everything about purchase orders, step by step: what to do, when, who, and why.',
  search: 'Search the Guide',
  searchEmpty: 'Nothing in the Guide matches “{q}”.',
  searchCount: '{n} sections match “{q}”.',
  contents: 'Contents',
  previous: 'Previous',
  next: 'Next',
  printChapter: 'Print this chapter',
  printAll: 'Print the whole Guide',
  doIt: 'Do it now',
  goodToKnow: 'Good to know',
  watchOut: 'Watch out',
  textVersion: 'Text version of this diagram',
  open: 'Open the Guide',
  help: 'Help: {chapter}',
  chapter: 'Chapter {n}',
  servicesNone: 'none set up',
});

export const CHAPTERS = [
  {
    id: 'big-picture',
    title: 'The big picture',
    lead: 'A purchase, from the need to the end of the PO: the steps, who acts at each one, and where it happens.',
    sections: [
      {
        id: 'life',
        title: 'The life of a purchase',
        blocks: [
          ['p', 'Every purchase follows the same path. PO Boost helps at each step, but the PO itself lives in **Talentia Finance**, and its approval in **VDoc**.'],
          ['diagram', 'lifecycle'],
          ['steps', [
            '**Need.** You need people\'s time, licenses, a fixed-price piece of work or goods.',
            '**Choose what and who.** The supplier, the resource, the period: following your organization\'s purchasing rules.',
            '**Budget check.** The budget line it falls on, and whether a PO already exists that you could renew or extend.',
            '**Create the PO.** In PO Boost (**New purchase order**): it is created in Talentia and gets a PO number.',
            '**Approval.** VDoc asks the approvers, level by level.',
            '**Sent to the supplier.** Once approved, the PO is sent to the supplier from VDoc.',
            '**Delivery or work done.** The supplier delivers, or the consultant works.',
            '**Monthly receipts.** Each month, you receive in Talentia what was delivered or done that month.',
            '**Invoices.** The supplier invoices; the invoices are recorded in Talentia and matched to the receipts.',
            '**Paid.** An invoice is paid for what was received.',
            '**The end.** The PO is received in full, locked after its last receipt, or closed.',
          ]],
        ],
      },
      {
        id: 'who',
        title: 'Who acts',
        blocks: [
          ['table', {
            head: ['Who', 'What they do'],
            rows: [
              ['**Requester**', 'Creates the PO, receives it each month, follows it to its end.'],
              ['**PO owner**', 'The person the PO really belongs to, when it is not its requester (**Set owner…** on a PO\'s page). They receive it.'],
              ['**Covering colleague**', 'Receives for someone who is away (**Covering**).'],
              ['**Approvers**', 'Approve or refuse the PO in VDoc, one level after the other.'],
              ['**Finance**', 'Books each month\'s receipts (its accruals), pays the invoices, and closes POs.'],
              ['**Supplier**', 'Delivers or does the work, then invoices.'],
              ['**Your organization\'s services**', 'A service connected to PO Boost, such as a tracker validating consultants\' days ({services}).'],
            ],
          }],
        ],
      },
      {
        id: 'where',
        title: 'Where each step happens',
        blocks: [
          ['list', [
            '**PO Boost:** preparing and checking the PO, receipts, following approvals, reminders, reports.',
            '**Talentia Finance:** where the PO, its receipts and its invoices are kept. PO Boost reads and writes there with your own account, using the same screens and rights.',
            '**VDoc:** approval, and sending the PO to the supplier.',
            '**Your organization\'s services:** what they do (for example, validating days) before you receive.',
          ]],
          ['tip', 'PO Boost never does more than you could do yourself in Talentia: it uses your account and your rights.'],
        ],
      },
    ],
  },
  {
    id: 'before',
    title: 'Before the PO: what are you buying?',
    lead: 'What you buy decides how the PO is written and how it will be received.',
    sections: [
      {
        id: 'decide',
        title: 'Four kinds of purchase',
        blocks: [
          ['diagram', 'buying'],
          ['table', {
            head: ['You buy', 'Lines', 'Received'],
            rows: [
              ['**People\'s time** (consultants, contractors)', 'A quantity of days (unit **J**) at a day rate, one line per role or person.', 'Each month, the days worked that month.'],
              ['**Licenses, subscriptions, maintenance**', 'A quantity (seats, units) or an amount, usually for a year.', 'Often **received automatically** when the invoice comes in (below); otherwise when delivered. Renewed before the end.'],
              ['**Fixed-price work**', 'An amount (quantity 0, received by amount), or one line per milestone.', 'At each milestone, the amount it is worth.'],
              ['**Goods**', 'A quantity of units at a unit price.', 'What was delivered.'],
            ],
          }],
        ],
      },
      {
        id: 'check',
        title: 'What to check first',
        blocks: [
          ['steps', [
            '**Follow your organization\'s purchasing rules:** how to choose the supplier and the resource, quotes, contracts.',
            '**The budget line** it falls on, and what is left on it (**Budgets**, when your organization uses it).',
            '**An existing PO** for the same supplier and need: renewing it (**Renew for the next period**) or ordering again (**New PO from this one**) keeps things linked and consistent.',
            '**The approvals** this purchase will need: VDoc decides the levels from the PO.',
          ]],
          ['tip', 'In **New purchase order**, choosing a supplier can offer **Like last time?**: its latest PO\'s department, nature and lines, ready to adjust. The line descriptions are left empty, to be written for this purchase.'],
          ['do', 'newPo'],
        ],
      },
      {
        id: 'paid-ahead',
        title: 'Paid in advance: received automatically',
        blocks: [
          ['p', 'Subscriptions, yearly maintenance and other services you pay **before** they are delivered are usually ordered with a **nature received automatically**: Talentia receives the PO itself when the supplier\'s invoice comes in. You never receive it by hand.'],
          ['tip', 'In many organizations, the nature used for this is called *Loyer* (rent) in Talentia. Choosing the nature tells you which way the PO will be received (see *Creating a PO*).'],
        ],
      },
    ],
  },
  {
    id: 'create',
    title: 'Creating a PO',
    lead: 'The kinds of PO, what each field means, and what PO Boost checks before Talentia creates it.',
    sections: [
      {
        id: 'kinds',
        title: 'Which PO?',
        blocks: [
          ['list', [
            '**By quantity:** days, months or units at a unit price. Received by quantity.',
            '**By amount:** a line of quantity 0 with its amount (fixed-price work, a license amount). Received by amount.',
            '**One line or several:** several lines for several roles, items or budget years. PO Boost asks why there are several, to name them clearly.',
            '**A renewal:** **Renew for the next period** on an active PO starts a new PO for the next period, linked to the first.',
            '**A copy or a template:** **New PO from this one**, **Start from…**, **Save as template**. A copy or a renewal first asks what to take: untick anything you want to fill in again. Line descriptions start unticked.',
            '**A replacement:** a new PO that takes over from another: link them (**Linked POs**), and lock or close the old one (see *Ending a PO*).',
          ]],
        ],
      },
      {
        id: 'receipt-mode',
        title: 'Received by hand, or automatically',
        blocks: [
          ['p', 'The **nature** you choose decides how the PO will be received. Talentia says it as soon as you choose it (*Réception manuelle*), and PO Boost shows it under the nature:'],
          ['diagram', 'receiptMode'],
          ['list', [
            '**Manual receipt:** you receive the PO yourself, each month, as the work is done or the goods are delivered.',
            '**Automatic receipt:** Talentia receives the PO when the supplier\'s invoice comes in: for subscriptions, maintenance or services paid in advance. No monthly receipts.',
          ]],
          ['tip', 'PO Boost never changes that choice: it sends what Talentia\'s form says for the nature.'],
        ],
      },
      {
        id: 'steps',
        title: 'The steps in PO Boost',
        blocks: [
          ['steps', [
            '**Start.** **Start from scratch**, continue a draft, or **Reuse a purchase** (your templates, your POs, those sent with PO Boost).',
            '**Supplier.** Find it by name or code.',
            '**Order.** **PO description**, **Department**, **Nature**, its **Analytics** (budget axes), **Expected delivery date** (empty until you choose it, also on a copy or a renewal), an optional **Header note**, and files such as the quote.',
            '**Lines.** For each line: **Category**, **Subcategory**, **Item**, **Line description**, **Quantity**, **Unit**, **Unit price excl. tax**, and the **Budget year** when asked.',
            '**Review & send.** PO Boost checks everything, then creates the PO in Talentia and submits it for approval (Talentia\'s *Valider l\'engagement*).',
          ]],
          ['tip', 'Your work is saved as a **draft** in this browser as you type (**Drafts**). Nothing reaches Talentia before **Review & send**.'],
          ['do', 'newPo'],
        ],
      },
      {
        id: 'checks',
        title: 'What is checked before sending',
        blocks: [
          ['list', [
            '**The codes** (supplier, department, nature, each line\'s codes) are checked with Talentia; a code Talentia refuses stops the send.',
            '**Duplicates:** your recent Talentia POs and the POs sent with PO Boost are compared (same description, or same supplier and total). A possible duplicate must be confirmed: **I checked: this is a new, separate purchase**. A match that appears just before sending stops it.',
            '**The budget**, when your organization uses budgets in PO Boost.',
            '**Your confirmation** of the details: creating a PO cannot be undone from PO Boost.',
          ]],
          ['p', 'Then Talentia creates the PO: **Purchase order created**, with its PO number. Attached files are added once it exists, then checked in Talentia.'],
        ],
      },
      {
        id: 'statuses',
        title: 'A PO\'s statuses',
        blocks: [
          ['diagram', 'statuses'],
          ['table', {
            head: ['PO Boost shows', 'Talentia', 'Means'],
            rows: [
              ['**Drafts**', '—', 'Only in this browser, not sent yet.'],
              ['**Being entered**', '*En cours de saisie* (0)', 'Created in Talentia, not submitted yet.'],
              ['**Approval · level n of m**', '*Workflow externe* (8)', 'In VDoc\'s approval.'],
              ['**Approved · to send to supplier**', '*Validé* (2)', 'Approved; to send to the supplier from VDoc.'],
              ['**To receive · month**', '*Validé* (2)', 'Active: receive it month by month.'],
              ['**Received in full**', '*Réceptionné* (3)', 'Everything ordered was received.'],
              ['**Marked received · n%**', '*Réceptionné* (3)', 'Talentia marks it received with less than ordered.'],
              ['**Locked · amount released**', '*Réceptionné* (3), blocked', 'Locked after its last receipt: the rest released.'],
              ['**Received automatically**', '*Réception manuelle*: no', 'Talentia receives it when the invoice comes in: nothing to receive by hand.'],
              ['**Closed**', '*Soldé*', 'Closed: no more receipts or invoices.'],
              ['**Left before approval**', '—', 'Refused, withdrawn or deleted before approval.'],
            ],
          }],
        ],
      },
    ],
  },
  {
    id: 'approval',
    title: 'Approval',
    lead: 'VDoc asks the approvers level by level; PO Boost shows where the PO waits and helps you chase.',
    sections: [
      {
        id: 'levels',
        title: 'Levels and approvers',
        blocks: [
          ['diagram', 'approval'],
          ['p', 'When the PO is submitted, VDoc starts its approval (*Validation des commandes*). Each level is approved or refused by its approvers; the next level starts once the previous one approved. PO Boost reads VDoc and shows, on the PO\'s page, each level, who approves it and their decision.'],
          ['p', 'Approvers approve in VDoc: **Approve in VDoc** opens the PO there.'],
        ],
      },
      {
        id: 'follow',
        title: 'Following and chasing',
        blocks: [
          ['list', [
            '**Purchase orders → In approval** lists your POs waiting, with who they wait for and since when; **Your turn** shows those waiting for you.',
            '**Ask to approve** builds a ready message per approver, with their POs and how long they wait. **Copy** it for your chat, or **Open e-mail draft** and choose the recipient (PO Boost knows no e-mail address). The chase is recorded on each PO, with a next check three days later.',
            '**Team → Approvals** shows everyone\'s waiting POs.',
          ]],
          ['p', 'There is no usual delay: it depends on your organization and on the approvers.'],
          ['do', 'approvals'],
        ],
      },
      {
        id: 'after',
        title: 'Approved, or refused',
        blocks: [
          ['list', [
            '**Approved:** the PO is to send to the supplier. **Send to supplier** writes VDoc\'s e-mail here: choose the contact, change the text if you like, confirm, and VDoc sends it. PO Boost makes one attempt per confirmation and never retries by itself. You are not in copy. To add a contact or attach quotes, **Open in VDoc**. PO Boost shows the PO as sent once VDoc says so.',
            '**Refused:** PO Boost shows **Refused or canceled** with VDoc\'s words. Read the reason, then start a corrected PO (**New PO from this one**) if needed.',
          ]],
        ],
      },
    ],
  },
  {
    id: 'receiving',
    title: 'Receiving (receipts)',
    lead: 'The heart of a PO\'s life: each month, receive what was delivered or done.',
    sections: [
      {
        id: 'why',
        title: 'What a receipt is, and why it matters',
        blocks: [
          ['p', 'A receipt says, in Talentia, **what was delivered or done**, and when. It does two things:'],
          ['list', [
            '**It books the cost** in the month of the receipt date (Finance\'s accruals).',
            '**It lets invoices be paid**: an invoice is paid for what was received.',
          ]],
          ['diagram', 'receiptChain'],
        ],
      },
      {
        id: 'when',
        title: 'When',
        blocks: [
          ['p', 'Receipts are monthly: **by the end of each month**, receive what was delivered or done **that month**. In the fiscal year\'s last month ({fyLast}), receipts are due earlier: **{yearEndDue}**.'],
          ['diagram', 'month'],
          ['p', 'Finance books a month\'s receipts **on day {validationDay} of the next month**. A receipt missing then is not in that month\'s figures.'],
          ['tip', 'These dates are set in **Settings & help → Receipts** (your organization\'s defaults, or your own).'],
          ['do', 'settingsReceipts'],
        ],
      },
      {
        id: 'who',
        title: 'Who',
        blocks: [
          ['p', 'The requester, or the PO\'s owner. Someone covering for them can receive too (**Covering**). Team leads follow everyone\'s receipts in **Team → Month-end**.'],
        ],
      },
      {
        id: 'how',
        title: 'How, in PO Boost',
        blocks: [
          ['steps', [
            '**One PO:** **Receive** on its row or its page. Enter, line by line, what was received; PO Boost checks each quantity against what is still expected, then asks you to confirm. Talentia books it at once, and PO Boost reads it back.',
            '**All this month\'s:** **Receive this month (n)** in **Purchase orders → Active** opens every PO still to receive this month in one screen; a PO left empty is not received this time.',
            '**From a service:** where a service validates days ({services}), its page offers to receive them: PO Boost opens a review of the validated days, you confirm, it receives them in Talentia and sends the results back.',
            '**Everything left at once:** **Receive everything left…** (the **⋮** beside **Receive**, Talentia\'s *Réception totale*): one receipt of the whole rest, its amount set by Talentia. It can still be canceled until Finance closes the current month.',
          ]],
          ['p', 'The receipt date is today unless you change it; while last month is still open, one click dates it on last month\'s last day. It is never after today.'],
          ['do', 'receiveMonth'],
        ],
      },
      {
        id: 'auto',
        title: 'Some POs are never received by hand',
        blocks: [
          ['tip', 'A PO **received automatically** (its nature says no manual receipt) is received by Talentia when the supplier\'s invoice comes in. PO Boost offers no receipt, lock or cancel on it, and leaves it out of the receipts to do, the reminders and the Team board. Its badge says **Received automatically**.'],
        ],
      },
      {
        id: 'partial',
        title: 'Partial receipts are normal',
        blocks: [
          ['p', 'Receive only what came this month: the rest stays to receive in the next months. A PO can have many receipts.'],
          ['p', 'A month with nothing to receive can be marked **Not required this month** (in this browser only; Talentia is not changed).'],
        ],
      },
      {
        id: 'cancel',
        title: 'Canceling a receipt',
        blocks: [
          ['list', [
            'Only the **latest** receipt can be canceled (**Cancel receipt** in the PO\'s **Receipts** tab; Talentia\'s *Réception Annulation*). To cancel an earlier one, cancel the later ones first.',
            'Do it **before Finance closes the month**: after that, the month is booked. PO Boost still offers it for the latest receipt, and Talentia says whether it accepts.',
            'Talentia **refuses** once canceling would leave less received than invoiced.',
            'A receipt that locked its PO (below) cannot be canceled.',
          ]],
        ],
      },
      {
        id: 'lock',
        title: 'Lock after receipt',
        blocks: [
          ['p', 'When you receive a PO, you can tick **Lock this PO after this receipt (release the rest of its budget)** (Talentia\'s *Réception avec blocage*). It is offered only when Talentia offers it for that PO.'],
          ['list', [
            '**What it does:** the receipt is booked, then the PO is locked: what was not received is **released from its budget**, and nothing more can be received on it.',
            '**Why:** a clean budget, for example when a new PO replaces this one.',
            '**Optional:** leave it unticked and the rest simply stays to receive.',
          ]],
          ['diagram', 'lock'],
          ['risk', 'A lock **cannot be undone**, and **its receipt cannot be canceled**. PO Boost shows what will be released before you confirm, and asks you to tick a box per PO locked.'],
        ],
      },
      {
        id: 'wrong',
        title: 'What can go wrong',
        blocks: [
          ['table', {
            head: ['What', 'What PO Boost does'],
            rows: [
              ['Receiving more than delivered', 'Refuses more than is still expected; asks you to confirm every receipt. Cancel the latest receipt if needed.'],
              ['The wrong month, or the wrong year', 'Shows the date before you confirm. In the fiscal year\'s last months, receiving now what comes next year charges this year\'s budget.'],
              ['Forgetting a month', 'Counts the receipts still to do on its icon and on Home, colors them as the deadline nears, and can remind you (**Settings & help → Receipts**).'],
              ['**Locked in Talentia**', 'Someone is entering a receipt of the PO, or a receipt page of it was left open. PO Boost says so and checks again (**Check again**); Talentia releases it by itself within 24 hours.'],
              ['Talentia refuses a line', 'Nothing is booked; PO Boost shows Talentia\'s words for each line.'],
              ['Talentia does not answer clearly', 'PO Boost says it is not known and never sends it again by itself: check the PO in Talentia first.'],
            ],
          }],
        ],
      },
    ],
  },
  {
    id: 'invoices',
    title: 'Invoices and amounts',
    lead: 'Ordered, received, invoiced, left: what each means and why received should stay ahead of invoiced.',
    sections: [
      {
        id: 'amounts',
        title: 'Four amounts',
        blocks: [
          ['diagram', 'amounts'],
          ['list', [
            '**Ordered:** the PO\'s total.',
            '**Received:** what the receipts add up to.',
            '**Invoiced:** what the supplier\'s invoices add up to, as Talentia matched them to the receipts.',
            '**Still to receive:** ordered minus received.',
          ]],
          ['p', 'A PO\'s page shows them in its key figures and in **Received · amounts excl. tax**, with **Expected by today** when the PO has a period.'],
        ],
      },
      {
        id: 'ahead',
        title: 'Received ahead of invoiced',
        blocks: [
          ['p', 'An invoice is paid for what was received: an invoice above what was received waits. **Not invoiced** is what was received but not invoiced yet: the supplier\'s invoice should follow.'],
          ['tip', 'Talentia refuses to cancel a receipt once less would stay received than invoiced.'],
        ],
      },
      {
        id: 'before-delivery',
        title: 'Invoices before delivery',
        blocks: [
          ['p', 'For POs **received automatically** (subscriptions, maintenance, services paid in advance), the invoice comes first: Talentia receives the PO when it comes in. Until then, nothing is received; once it is, received and invoiced go together. Close such a PO only once its invoice is booked.'],
        ],
      },
    ],
  },
  {
    id: 'ending',
    title: 'Ending a PO',
    lead: 'Three ways a PO ends, what each allows afterward, and when to close.',
    sections: [
      {
        id: 'three',
        title: 'Three endings',
        blocks: [
          ['diagram', 'endings'],
          ['table', {
            head: ['', 'Received in full', 'Locked after receipt', 'Closed'],
            rows: [
              ['How', 'Everything ordered received', 'A receipt with **Lock this PO after this receipt**', '**Close PO…** (Talentia\'s *Solder*)'],
              ['More receipts', 'No: nothing left', 'No', 'No'],
              ['Cancel the latest receipt', 'Yes, as any receipt', 'No', 'No'],
              ['Invoices', 'Yes', 'Yes', 'No: an invoice can no longer be paid on it'],
              ['What was not received', '—', 'Released from its budget', 'Released'],
            ],
          }],
        ],
      },
      {
        id: 'close',
        title: 'Close PO',
        blocks: [
          ['p', '**Close PO…** on a PO\'s page closes it in Talentia. Close only once **every invoice is in**: an invoice arriving after the close cannot be paid on this PO.'],
          ['list', [
            'PO Boost holds the close back while more is received than invoiced, and says what is missing.',
            '**Close anyway…** is for when no invoice will ever come for it (the supplier will not invoice, or it was invoiced on another PO). A stronger confirmation names the amount not invoiced.',
            'Closing asks you to tick a box and type the PO\'s number.',
          ]],
          ['risk', 'Closing **cannot be undone**. In the fiscal year\'s last two months ({fyPrevLast} and {fyLast}), an invoice coming later may fall on next year\'s budget.'],
        ],
      },
      {
        id: 'replace',
        title: 'Renewing or replacing',
        blocks: [
          ['p', '**Renew for the next period** starts the next PO, linked to this one. PO Boost suggests it from 45 days before the period ends, or once 90% is received. **Linked POs** on a PO\'s page shows the POs it follows and those that follow it.'],
          ['p', 'When a new PO replaces an old one, lock the old one after its last receipt, or close it once its invoices are in.'],
        ],
      },
    ],
  },
  {
    id: 'timings',
    title: 'Timings at a glance',
    lead: 'The month, the fiscal year, renewals and reminders, on one page.',
    sections: [
      {
        id: 'year',
        title: 'The year',
        blocks: [
          ['diagram', 'year'],
          ['list', [
            '**Every month:** receipts by the month\'s last day; Finance books them on day {validationDay} of the next month.',
            '**The fiscal year** starts in {fyStart}; its last month is {fyLast}, with receipts due **{yearEndDue}**.',
            '**The last two months** ({fyPrevLast}, {fyLast}): closing a PO warns that a later invoice may fall on next year\'s budget, and receiving early charges this year.',
            '**Renewals:** suggested from 45 days before a PO\'s period ends.',
            '**POs received automatically:** no monthly receipts; Talentia receives them as their invoices come in.',
          ]],
        ],
      },
      {
        id: 'reminders',
        title: 'Reminders',
        blocks: [
          ['list', [
            '**The PO Boost icon** counts the receipts still to do this month and the POs waiting for your approval (**Show counts on the PO Boost icon**).',
            '**A reminder** before the month-end deadline, once a day at the time you choose (**Remind me before the month-end receipts deadline**, off by default).',
          ]],
          ['do', 'settingsReceipts'],
        ],
      },
    ],
  },
  {
    id: 'roles',
    title: 'Who does what',
    lead: 'Each person\'s part, step by step, and how teams share the work.',
    sections: [
      {
        id: 'matrix',
        title: 'Roles and steps',
        blocks: [
          ['table', {
            head: ['', 'Create', 'Approve', 'Receive', 'Invoices', 'Close'],
            rows: [
              ['**Requester / owner**', '✓', '', '✓', '', '✓'],
              ['**Covering colleague**', '', '', '✓', '', ''],
              ['**Approvers**', '', '✓', '', '', ''],
              ['**Finance**', '', '', 'Books the month', '✓', '✓'],
              ['**Supplier**', '', '', 'Delivers', 'Invoices', ''],
              ['**Service (tracker)**', '', '', 'Validates days', '', ''],
              ['**PO Boost**', 'Checks', 'Follows', 'Checks, reminds', 'Shows', 'Checks'],
            ],
          }],
        ],
      },
      {
        id: 'owners',
        title: 'Owners, covering, team',
        blocks: [
          ['list', [
            '**Owner:** **Set owner…** on a PO\'s page says whose PO it really is, for everyone.',
            '**Managed by me:** a colleague\'s PO counts as yours in PO Boost (Talentia is not changed).',
            '**Covering:** while a colleague is away, their POs count as yours (**Purchase orders → Covering**).',
            '**Team:** who is to receive or approve what this month, person by person, with **Ask to receive** and **Ask to approve**.',
          ]],
          ['do', 'team'],
        ],
      },
    ],
  },
  {
    id: 'services',
    title: 'Working with your organization\'s services',
    lead: 'A service connected to PO Boost, such as a tracker of consultants\' days.',
    sections: [
      {
        id: 'what',
        title: 'What is exchanged',
        blocks: [
          ['services', [
            ['p', 'Your organization connects: **{services}**.'],
            ['diagram', 'services'],
            ['steps', [
              '**Validated days in:** the service validates the days worked; you receive them in PO Boost after a review.',
              '**Results back:** once Talentia confirmed the receipts, PO Boost tells the service, in days.',
              '**The tracker updated from Talentia:** on request, a snapshot of your POs in its scope, checked by the service before anything changes.',
            ]],
            ['tip', 'PO Boost never sends amounts, people\'s names or your Talentia session: days only.'],
          ]],
          ['noServices', [
            ['p', 'Your organization connects no service to PO Boost. If it does one day, this chapter will say what is exchanged.'],
          ]],
        ],
      },
      {
        id: 'popup',
        title: 'On the service\'s page',
        blocks: [
          ['list', [
            '**PO Boost\'s icon** on the service\'s page opens a small window: one button for what the page shows (a person, a PO, the list).',
            '**Receive in Talentia anyway…** when the service offers nothing to receive there: PO Boost opens where you receive by hand; nothing is sent to the service.',
            '**More → Update the tracker from Talentia**: the snapshot above.',
          ]],
          ['do', 'settingsOrg'],
        ],
      },
      {
        id: 'po',
        title: 'On a PO\'s page',
        blocks: [
          ['list', [
            '**From {service}**, when the service offers it: its figures for this PO in days, its people\'s rows and notes as it gives them. Days beyond what the PO can still take are said, never offered to receive.',
            '**Refresh from Talentia**, when the service says its figures may be out of date: this PO only is read in Talentia now and sent after you check the service\'s dry run.',
            '**Tell {service} about this receipt**, after a receipt you entered by hand on days the service approved: one click sends the result, in days. Nothing is sent by itself.',
          ]],
          ['tip', 'The popup says **Receive by tomorrow** when the service\'s next deadline is that close.'],
        ],
      },
    ],
  },
  {
    id: 'finance',
    title: 'Finance and reports',
    lead: 'What each Finance page answers, in one line.',
    sections: [
      {
        id: 'pages',
        title: 'The pages',
        blocks: [
          ['table', {
            head: ['Page', 'Answers'],
            rows: [
              ['**Finance overview**', 'Where ordered, received and still to receive stand.'],
              ['**Spend analysis**', 'Where the money goes, grouped and split as you choose.'],
              ['**Departments**', 'Each department\'s totals, receipt pace, this month\'s receipts and waiting approvals.'],
              ['**Budgets**', 'What is ordered, received and left on each of your budget lines, and the POs not linked to one.'],
              ['**Reports**', 'Ready-made Excel and CSV reports: open commitments, received not invoiced, awaiting approval, lead times…'],
            ],
          }],
          ['p', '**Reports → Month-end closing pack** gathers what Finance needs at month end.'],
          ['do', 'reports'],
        ],
      },
      {
        id: 'budgets',
        title: 'Budgets',
        blocks: [
          ['p', '**Budgets** follows your own **budget lines**: what each has for the year (its budget, or its latest forecast), what is ordered and received on its POs, and what is left. What is **received** comes off the budget; what is ordered shows next to it.'],
          ['steps', [
            '**New budget line**, or **Import → Budget lines…** from your yearly budget file (CSV or Excel): only an ID is needed; the name, cost center, budget and forecast are optional. You choose the columns, then check what is new, changed or skipped before anything is saved.',
            'A PO whose *Référence externe* in Talentia holds a line\'s ID is linked by itself.',
            'Link the others from the **To link** tab, a PO\'s page (to one line, or split over several), the POs ticked in the PO list, or **Import → Links between POs and lines…**. A link made by hand wins.',
          ]],
          ['list', [
            '**Fiscal year**: each PO line counts in the fiscal year of its own date, else the PO\'s date. You can set another year when you link a PO.',
            '**Lines to watch**: over budget, near the limit (your alert level in Settings), or ordered over budget.',
            '**Read their lines**: PO Boost reads the lines of the year\'s POs in Talentia, a few at a time. Until then, a PO counts in full in the year of its date.',
            '**Import the forecast** later in the year with the same IDs: what is left is then counted from it, and the budget stays.',
            '**Export** saves the figures of the year, or your lines and links as files a colleague can import.',
            '**Templates**: each import says what the file must contain and gives an empty Excel or CSV template to fill. Its headings are in your language; examples are on a separate sheet of the Excel one, never imported.',
            '**A CSV file** can use a comma, a semicolon, a tab or |, in any usual encoding. PO Boost shows what it found; if the sample looks wrong, change the separator or the encoding there.',
          ]],
          ['tip', 'On a new PO, pick the budget line on each line: its ID goes into the *Référence externe*, and the PO is linked by itself. On a PO that exists, the link stays in PO Boost: nothing is written to Talentia.'],
        ],
      },
    ],
  },
  {
    id: 'glossary',
    title: 'Glossary',
    lead: 'PO Boost\'s words, with Talentia\'s and VDoc\'s in italics.',
    sections: [
      {
        id: 'terms',
        title: 'Terms',
        blocks: [
          ['table', {
            head: ['Term', 'Means'],
            rows: [
              ['**PO** · *Engagement*', 'A purchase order: what was ordered from a supplier.'],
              ['**Receipt** · *Réception partielle*', 'What was delivered or done, entered line by line.'],
              ['**Receive everything left** · *Réception totale*', 'One receipt of the whole rest, its amount set by Talentia.'],
              ['**Lock after receipt** · *Réception avec blocage*', 'A receipt after which the PO is locked and the rest released.'],
              ['**Cancel receipt** · *Réception Annulation*', 'Takes back the PO\'s latest receipt.'],
              ['**Close PO** · *Solder*', 'Ends the PO: no more receipts or invoices.'],
              ['**Receipts and invoices** · *Révision*', 'Talentia\'s history of a PO: its receipts and the invoices matched to them.'],
              ['**Nature** · *Nature*', 'What kind of purchase it is, for accounting. It also decides whether the PO is received by hand.'],
              ['**Manual receipt** · *Réception manuelle*', 'Yes: you receive the PO each month. No: Talentia receives it automatically when the invoice comes in.'],
              ['**Department** · *Service*', 'The department the PO belongs to.'],
              ['**Analytics** · *Axes*', 'The budget codes the PO is charged to.'],
              ['**Approval** · *VDoc, Validation des commandes*', 'The approval process, level by level.'],
              ['**Being entered / Awaiting approval / Approved / Received** · *0 / 8 / 2 / 3*', 'Talentia\'s statuses, as PO Boost shows them.'],
              ['**Locked in Talentia** · *engagement verrouillé*', 'A receipt of the PO is being entered somewhere: no receipt for now. Not the same as a PO locked after its receipt.'],
              ['**Accruals** · *provisions*', 'Finance books each month\'s receipts as the month\'s costs.'],
            ],
          }],
        ],
      },
    ],
  },
  {
    id: 'faq',
    title: 'Questions and troubleshooting',
    lead: 'Answers to what happens most.',
    sections: [
      {
        id: 'service-nothing',
        title: '“Nothing to receive” in the service, but there are days to receive',
        blocks: [['p', 'The service has nothing validated for that page yet. **Receive in Talentia anyway…** opens PO Boost where you receive by hand; nothing is sent to the service.']],
      },
      {
        id: 'service-open',
        title: '“Open the service and sign in, then try again”',
        blocks: [['p', 'PO Boost works with the service through one of its tabs, signed in. **Open {service}** opens or brings it forward; PO Boost then goes on by itself. If the tab is open but cannot be reached, **Reload tab** once.']],
      },
      {
        id: 'vanished',
        title: 'A PO vanished from To receive',
        blocks: [['p', 'It was received in full, locked after its last receipt, or closed: look in **Purchase orders → Closed**, where its badge says how it ended.'], ['do', 'closed']],
      },
      {
        id: 'locked-talentia',
        title: '“Locked in Talentia”',
        blocks: [['p', 'Someone is entering a receipt of this PO, or a receipt page of it was left open (by you or someone else). No receipt can be entered for now. **Check again** asks Talentia; it releases the PO by itself within 24 hours. This is not the same as **Locked** after a receipt, which is final.']],
      },
      {
        id: 'no-receive',
        title: 'Why can\'t I receive this PO?',
        blocks: [['p', 'Its badge says why. **Received automatically:** Talentia receives it when the invoice comes in, never by hand. **Locked:** it was locked after its last receipt. **Locked in Talentia:** a receipt of it is being entered somewhere; check again later. **Received in full** or **Closed:** nothing is left to receive.']],
      },
      {
        id: 'refused',
        title: 'A receipt was refused',
        blocks: [['p', 'Talentia refused a line: nothing was booked. PO Boost shows Talentia\'s words for each line; correct them and receive again.']],
      },
      {
        id: 'wrong-month',
        title: 'I received in the wrong month',
        blocks: [['p', 'Cancel the latest receipt (**Cancel receipt**, before Finance closes the month), then receive again with the right date.']],
      },
      {
        id: 'cancel',
        title: 'I cannot cancel a receipt',
        blocks: [['p', 'Only the latest receipt can be canceled. Talentia refuses once canceling would leave less received than invoiced, and a receipt that locked its PO can never be canceled. Hovering the button says why.']],
      },
      {
        id: 'invoice-missing',
        title: 'Close PO says an invoice is missing',
        blocks: [['p', 'More was received than invoiced: wait for the invoice, then close. If no invoice will ever come, **Close anyway…** closes it after a stronger confirmation.']],
      },
      {
        id: 'update',
        title: '“A new version is ready”',
        blocks: [['p', 'Your browser has downloaded a new version of PO Boost but cannot install it while PO Boost is open. **Update now** installs it and brings you back to this page; your other PO Boost tabs close. **Ask me again in 10 minutes** waits. It never updates while something is being sent or saved, and says what typed text would be lost.']],
      },
      {
        id: 'session',
        title: 'Signed out, or the session expired',
        blocks: [['p', '**Sign in to Talentia** at the top of PO Boost. Nothing is lost: drafts stay in this browser.']],
      },
    ],
  },
];

// The diagrams' words: a title and a description each (read by screen readers), and their labels.
export const DIAGRAMS = Object.freeze({
  lifecycle: {
    title: 'The life of a purchase',
    desc: 'From the need to the end of the PO, step by step, with where each step happens.',
    steps: ['Need', 'Choose what and who', 'Budget check', 'Create the PO', 'Approval', 'Sent to the supplier', 'Delivery / work done', 'Monthly receipts', 'Invoices', 'Paid', 'The end'],
    where: ['You', 'You', 'PO Boost', 'PO Boost → Talentia', 'VDoc', 'VDoc', 'Supplier', 'PO Boost → Talentia', 'Talentia', 'Finance', 'Talentia'],
    ends: 'Received in full · Locked · Closed',
  },
  receiptMode: {
    title: 'Manual or automatic receipt',
    desc: 'The nature decides: with manual receipt you receive each month; without, Talentia receives the PO when the invoice comes in.',
    question: 'The nature: manual receipt?',
    yes: 'Yes',
    no: 'No',
    manual: ['You receive each month', 'as the work is done'],
    auto: ['Talentia receives it', 'when the invoice comes in'],
  },
  buying: {
    title: 'What are you buying?',
    desc: 'Four kinds of purchase, and the lines each one takes.',
    question: 'What are you buying?',
    kinds: ['People\'s time', 'Licenses, subscriptions', 'Fixed-price work', 'Goods'],
    lines: ['Days (J) × day rate', 'Quantity or amount, yearly', 'Amount, or milestones', 'Units × unit price'],
  },
  statuses: {
    title: 'A PO\'s statuses',
    desc: 'From the draft to the end, and what can stop it before approval.',
    states: ['Draft', 'Being entered', 'Awaiting approval', 'Approved', 'To receive', 'Received in full', 'Locked', 'Closed'],
    off: 'Left before approval',
  },
  approval: {
    title: 'Approval in VDoc',
    desc: 'The PO is approved level by level; a refusal stops it; once approved it is sent to the supplier.',
    steps: ['Submitted', 'Level 1', 'Level 2', '…', 'Approved', 'Sent to the supplier'],
    refused: 'Refused',
  },
  receiptChain: {
    title: 'From receipt to payment',
    desc: 'A receipt books the cost and lets the matching invoice be paid.',
    steps: ['Receipt', 'Cost booked in its month', 'Invoice matched', 'Invoice paid'],
  },
  month: {
    title: 'A month of receipts',
    desc: 'Work during the month, days validated if a service is used, receipts by the deadline, then Finance books the month.',
    steps: ['Work done', 'Days validated (service)', 'Receipt by the deadline', 'Finance books the month'],
    when: ['During the month', 'Before the deadline', 'By the last day', 'Day {validationDay} of the next month'],
  },
  lock: {
    title: 'A PO\'s amounts, before and after a lock',
    desc: 'Before: received, and still to receive. After the receipt with a lock: received, and the rest released from the budget.',
    before: 'Before',
    after: 'After the lock',
    received: 'Received',
    now: 'This receipt',
    left: 'Still to receive',
    released: 'Released',
  },
  amounts: {
    title: 'Ordered, received, invoiced',
    desc: 'Received is part of what was ordered; invoiced is part of what was received.',
    ordered: 'Ordered',
    received: 'Received',
    invoiced: 'Invoiced',
    notInvoiced: 'Not invoiced',
    left: 'Still to receive',
  },
  endings: {
    title: 'Three ways a PO ends',
    desc: 'Received in full, locked after receipt, or closed, and what each still allows.',
    ends: ['Received in full', 'Locked after receipt', 'Closed'],
    notes: ['Latest receipt can be canceled · invoices yes', 'No cancel · rest released · invoices yes', 'No receipts · no invoices'],
  },
  year: {
    title: 'The fiscal year',
    desc: 'Twelve months from {fyStart}: receipts each month, Finance books each month, the last two months need care, the last month is due earlier.',
    monthly: 'Receipts by month end',
    yearEnd: 'Last two months: year-end care',
    due: 'Due {yearEndDue}',
  },
  services: {
    title: 'PO Boost and your organization\'s services',
    desc: 'The service sends validated days; PO Boost receives them in Talentia and sends the results back, days only.',
    service: 'Service',
    poBoost: 'PO Boost',
    talentia: 'Talentia',
    days: 'Validated days',
    receipts: 'Receipts',
    results: 'Results (days only)',
    snapshot: 'Update from Talentia',
  },
});

// "Do it now": where each button goes (lib/guide.js DO_TARGETS), its words.
export const DO = Object.freeze({
  newPo: 'New purchase order',
  approvals: 'Purchase orders → In approval',
  receiveMonth: 'Purchase orders → To receive this month',
  closed: 'Purchase orders → Closed',
  settingsReceipts: 'Settings & help → Receipts',
  settingsOrg: 'Settings & help → Organization',
  team: 'Team',
  reports: 'Reports',
});

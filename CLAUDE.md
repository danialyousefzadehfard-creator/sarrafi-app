# Sarrafi ledger (PWA)

Currency-exchange ledger with a small CRM. Persian (RTL) first, Turkish second. Static files, no build step, no dependencies: GitHub Pages serves `main` as it is, so every push to `main` is a release. Accounts and sync use Supabase; the app is complete without them.

| File | Holds |
| --- | --- |
| `core.js` | all calculations, Solar Hijri dates, number parsing, backup validation, CSV. No DOM |
| `app.js` | pages (`pages.*`), entry forms, click handlers (`actions.*`), account card |
| `pdf.js` | makes a PDF of a table: drawn on a canvas, no app state |
| `paper.js` | draws what a customer gets, the statement and the slips, on a canvas; no app state |
| `sync.js` | this device's storage, sign-in, sync. No DOM |
| `supabase/` | database table with its access rules, and sign-in settings |
| `i18n.js` | Turkish texts, keyed by the Persian text in `T('...')`. A missing one fails the tests |
| `app.css` | design tokens at the top (light and dark), then components |
| `sw.js` | offline cache |
| `tests/` | `powershell -ExecutionPolicy Bypass -File tests/run.ps1` and, at the same time, `-Page deals -Port 8767`, `-Page more -Port 8768` and `-Page pairs -Port 8772`; then `-Page many -Port 8769` (150 customers, 5000 entries, checked by a second bookkeeper that shares no code with the app) and `-Page wild -Port 8771` (random ledgers, every page at phone size, a careless user). Failures only |

Work economically: grep for the function and read that part, not whole files.

Rules
- Release: raise `VERSION` in `sw.js`, or installed apps never update. New files go in its `FILES`.
- A money rule changes only in `core.js`, with a test. Profit = amount x (sale rate - cost), on sales only.
- Purchases are never averaged together (the user asked for this): each is a lot in `compute().lots`. A sale takes the purchase picked in `lot` (its `n`, `OPENING` for the opening balance, 0 for automatic), then the newest ones; `from` on its row says which. Expenses and withdrawals take the oldest. `avg` only values what is left. The quick flow (`openPair`, form `pair`, three steps, also at `#/quick`) saves a purchase, its sales (one to ten) and what was paid as ordinary entries in one commit; a receipt made there has `with`, the `n` of its trade, and deleting the trade offers to take it along. A flow closed half way is kept in `draft`; `out` on a purchase's row lists the sales made from it.
- A trade may be written as a sum of toman: `toman` holds the sum exactly and wins over amount x rate (`tomanOf`), `amount` is whole (gold and coins 3 decimals). A lot then costs `total / amount`, and `say` is the rate as written. Profits are kept exact and shown with `whole`, so shown parts may differ from their shown sum by a thousand.
- Every amount in every currency is whole, half going up (the user asked for this); `FINE` (gold, coins) keeps 3 decimals, rates keep theirs. Toman is rounded to whole thousands, trades, receipts, balances and shown profits alike (the user wants its last three digits always 0); less than 500 stays. `wholeOf()` rounds one, `wholeAll()` a whole ledger: on reading saved data (`readBackup`) and in `commit()`. A trade that changes keeps the toman it came to, in `toman`. Forms read amounts with `amt()`; Never round in the field itself: the currency is often chosen after the amount, and lira was once rounded as toman that way.
- Customer balance = sold - bought - received + paid; positive means the customer owes the user.
- Saved data has `v: 2`; `readBackup` also reads version 1. If the shape changes, raise `v` and keep reading the old ones.
- New currency: one line in `CURRENCIES` (core.js) and its name in i18n.js. Its cash box and forms follow. Also raise `V` in sync.js. Gold is one of them, counted in grams (`unit`, `label`).
- Each box has a book quantity (trades and moves) and an in-hand one (`inHand`: book less what customers owe). Expenses lower net profit.
- A trade with `settled` counts as received and paid at once, so it leaves no customer balance.
- `people[].debts` holds what was open before this ledger, by currency (positive: the customer owes the user). It counts in balances, boxes and capital, never in cost or profit.
- A new field on a saved entry: also raise `V` in sync.js, so that updated devices fetch everything again.
- A swap is a trade with `side: 'swap'`: gives `amount` of `cur`, takes `amount2` of `cur2`, with optional `place`/`place2` and an optional toman `rate` (0 when empty). Rules are in `swap()` in core.js.
- A deal is a trade with `side: 'deal'`: `amount` of `cur` passes between `customer` and `partner` (`dir` 'in': the customer gives it), against `amount2` (customer) and `amount3` (partner) of `cur2`. The gap is the `gain`, in `cur2`; `gains()` adds them up.
- Every entry may have a `place` (city; swaps and deals also `place2`, for `cur2`). `byCity` splits what is in hand, never the book quantity, and must add up to `inHand`. The toman side of a trade has no city; toman receipts and moves may have one.
- An expense is a move with `dir: 'expense'`; what it was for is its `note`, and `expenses()` groups by that. In toman it counts at cost, else at today's rate, else its currency is in `unpriced`. One with `personal: true` is only counted, by day and month: it touches no box, capital or profit (the user asked for this).
- `val` on a deal, a same-currency swap or spending in a currency is that currency's toman rate on its day, kept by `stamp()` in `commit()`. It counts while nothing of the currency has been bought; without it the nearest trade, then today's rate. So past profit never moves with the market.
- The user's own accounts (page `own`) are moves with `personal: true` and a `bank`: `own-in`, `own-out`, and personal expenses paid from it. `fix` marks an entry that only sets the balance right. `ownAccounts`, `ownFlow`. They never touch the business. Versions before 35 drop `own-` entries instead of reading them as box moves.
- `reasons()` says why a customer's balance is what it is: the entries since it was last even (pages `debts` and `debts/<key>`).
- Persian shows the Gregorian date beside the Solar Hijri one: use `both`, `dayBoth` and `monthName` for a date the user reads. Turkish shows Gregorian only.
- Deleting always goes through `discard` (trash, one row per item, a shared `batch`) and comes back with `restore`; `tidy` drops rows after 30 days.
- `counts` holds counted boxes (`real` against `book`, the in-hand quantity then). It changes no box; the optional correction is an ordinary move.
- `history` gives each entry's change in each person's balance; the statement and the age of debts are built on it.
- Rates sit in their own row, `rates/main` (not under `settings/`: versions before 16 would read that as an empty opening balance). `auto` fills them every five minutes from the `rates` function and never replaces the user's own; `cross` (how much of each currency a dollar is on the world market) and `crossAt` come always. The function asks ten sources and drops what does not agree; its answer keeps `rates` as older versions read it.
- `photo` on an entry is the id of a JPEG kept outside the ledger: IndexedDB here, the private bucket `photos/<owner>/<id>.jpg` there. `commit()` drops a picture once nothing, the trash included, points to it. Backup files hold no pictures.
- Staff: `members` ties an account to an owner. The database gives staff only the rows they wrote (`author`) and takes only trades, receipts and trash from them. `staff` in app.js only hides pages; it is not what protects the data. `by` is their name on the entry.
- One currency sold and another bought with its toman: the purchase has `back` (the sale's `n`) and `par` (the market's rate between the two that day). `round()` gives what the dearer currency came to and the gain against the market. The user wants the profit of such a pair to come from the pair alone, so `compute()` makes the gain the profit of the sale (`rounds`, `own` = the share left to ordinary lots) and puts what older purchases had cost more or less in `stock`, its own line in the balance sheet. What of the bought currency is sold or exchanged later earns there, so that share falls back to the lots: nothing is counted twice. The tie can be made from either form (`paintBack`, `tieSale`) and is kept on the purchase.
- A trade written as a rate between two currencies (51.5 lira a dollar) carries `fx`: base, the rate bought and sold at, and which currency the size was written in. `parityTrade()` turns it into a deal (seller is `customer`, buyer is `partner`), or into a swap while only one side has happened; all sums come from the amounts, never from `fx`.
- A trade comes to whole thousands of toman (`tomanOf`), and its lot costs total / amount; `say` keeps the rate as written. A trade given to another customer takes its receipts along (`moveReceipts`). `closed` also holds the opening balance and the sums of old debts.
- The logo strip (`icons/bar.png`) stays in sight on every page: `.topbar` on phones, `.brand` in the rail on wide screens.
- `hidden` on a trade or receipt takes it off the lists (`seen`) and nothing else: every sum counts it. Statements fold such entries into one line (`folded`), so that they still add up; the user's own reports show them. Deleting asks which of the two is meant (`askRemove`).
- A trade for another day has `due`. It counts in balances and profit from its own date, as any open trade does; `due` only says when. Toman and currency may move on different days and in parts, so there is no tick for "done" (the user asked for this): `pending()` takes off what receipts have moved, first those made for the trade (`with`), then the customer's others, and drops a trade when nothing is left. It needs a name on every side.
- What is sold before it is bought costs the last rate until a purchase covers it (`cover`); then the sale's cost, profit and `from` are put right, on the sale's own day.
- `sheet()` works the capital out twice, from what there is and from how it came to be; `off` must be 0. A new way for money to move must keep it so (tests/deals.html tries 300 random ledgers). `audit()` lists what looks wrong. A deposit or withdrawal has its worth in `value`.
- The receipt form shows each customer's balance before and after (`paintBalance`). `slip()` knows two digits that changed places and a zero too many: the form asks once, `audit()` finds it later. `commit()` refuses sums above 1e14 toman (`tooBig`), where numbers lose their last digits.
- A new version starts by itself while no form is open; else it waits for the button.
- `closed` (a day): `commit()` refuses to change money up to it (`breaksClosed`); names, notes and pictures may change. It guards against slips, not against staff: the server does not know it.
- Boxes show what is in hand; the book quantity, with debts, comes second.
- Money that goes straight from one customer to another is one form and two receipts, tied by `twin` (each holds the other's `n`): editing one changes both (`mirror`), deleting asks about both. A `twin` that does not point back counts for nothing.
- The day (`#/day/<date>`) and month reports stand on `matched()`: each sale beside the purchase it came out of. `Pdf.make` takes several tables (`sections`) and draws all pages on one canvas, because phones cannot hold many.
- What customers get is drawn by `Paper.make(kind, doc, logo)`, JPEG pages: `statementDoc()` for the statement (on its page, in print, as PDF) and `slipDoc()` for the slip of one trade or receipt (a picture first, because WhatsApp shows it at once). Neither may name a profit, another customer or a note. A deal has a slip for each side. The logo comes from `icons/letterhead.png`; the user's own reports go without. The numbers at the foot are `contact` in the ledger's settings row, never in this repo (`card` there is an old picture, no longer used). An icon that changes gets a new file name, or installed apps keep the old one.
- A customer's file is `FILE` in app.js (five tabs, `#/c/<key>/<tab>`) on top of `profile()` in core.js. `supplied` is profit made on what was bought from them: already in the total, never added to it. `aging()` is first in, first out. Fields of the file: `details()` in core.js; `docs` are picture ids like `photo`. The credit limit warns, never blocks.
- The recovery code replaces email recovery (there is no mail server). The server keeps only its hash; it works once.
- Server functions: `supabase functions deploy <name> --no-verify-jwt --use-api`.
- The PIN lock is this device's only and does not encrypt anything.
- Another list of entries: `LISTS` in sync.js, `emptyState`/`readBackup`, and the id check in the database.
- Escape all user text with `esc()`. The CSP forbids inline styles and scripts.
- Local first: `commit()` writes this device's copy, marks changed entries as pending, and `Sync` sends them later. Never make saving wait for the network.
- One row per entry, id `trades/n<n>` or `people/<Sync.idOf(name)>`, `data` null once deleted. The server numbers rows with `rev`; the last one to arrive wins.
- New entries take `newN()` (time in ms), never `seq + 1`, or two devices would pick the same id.
- Another server: change `SERVER` in sync.js and `connect-src` in index.html, then run `supabase/migrations` there.
- After a change to sync.js or the database also run `tests/run.ps1 -Live` (real server, invented data) and remove the `sarrafi-test-` accounts it makes, after their pictures (`supabase storage rm`).
- Only the publishable key may be in this repo. The database password is outside it.
- Public repo: no real customer names, balances or tokens, in code, tests or screenshots.

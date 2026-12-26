# Sarrafi ledger (PWA)

Persian (RTL) currency-exchange ledger. Static files, no build step, no dependencies, no server: GitHub Pages serves `main` as it is, so every push is a release.

| File | Holds |
| --- | --- |
| `core.js` | all calculations, Solar Hijri dates, number parsing, backup validation, CSV. No DOM |
| `app.js` | pages (`pages.*`), entry forms, click handlers (`actions.*`), storage |
| `app.css` | design tokens at the top (light and dark), then components |
| `sw.js` | offline cache |
| `tests/` | `powershell -ExecutionPolicy Bypass -File tests/run.ps1` prints failures only |

Work economically: grep for the function and read that part, not whole files.

Rules
- Release: raise `VERSION` in `sw.js`, or installed apps never update. New files go in its `FILES`.
- A money rule changes only in `core.js`, with a test. Profit = amount x (sale rate - moving average cost), on sales only.
- Customer balance = sold - bought - received + paid; positive means the customer owes the user.
- Saved data has `v: 1`. If its shape changes, raise `v` and make `readBackup` convert the old one.
- Escape all user text with `esc()`. The CSP forbids inline styles and scripts.
- Public repo: no real customer names, balances or tokens, in code, tests or screenshots.

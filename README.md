# Peptide Log

Private, offline-friendly phone web app (PWA) for tracking daily peptide injections, flexible stacks, vials, injection-site rotation, and protocol notes.

Data stays in your browser’s local storage on that device. Nothing is uploaded to GitHub.

## Live site (GitHub Pages)

**https://smachage2019.github.io/peptide-log/**

1. Open the link on your phone.
2. **iPhone:** Safari → Share → **Add to Home Screen**.
3. **Android:** Chrome → menu → **Install app** / **Add to Home screen**.

Your dose history never leaves the device; only the app code is public in this repo.

## Local testing

```powershell
cd E:\peptide-tracker
python -m http.server 5173
```

Then open `http://localhost:5173`.

## What it tracks

| Area | Details |
|------|---------|
| **Today** | Scheduled checklist, one-tap take/skip, bulk “log remaining”, adherence bar |
| **Stack** | Add/edit/archive peptides as protocols change |
| **Schedule** | Daily, specific weekdays, every N days, or as-needed |
| **Dose log** | Dose, unit, time, site, vial, side effects, notes |
| **Sites** | Abdomen/thigh/arm/glute L·R with rotation suggestions |
| **Vials** | Recon date, concentration, powder/BAC water, lot, BUD |
| **History** | Filter by peptide, 7-day stats |
| **Backup** | Export/import JSON; export CSV for spreadsheets |

## Tips

- Build your **Stack** first (dose + schedule). **Today** then becomes a checklist.
- When you start a new vial, open **Stack → Vials → New vial / recon**.
- Use **More → Export JSON** before clearing browser data or switching phones.
- This is a personal adherence tool, not medical advice. Follow your clinician’s dosing and sterile technique guidance.

## Privacy

- No accounts, no analytics, no network calls for your data.
- Clearing site data in the browser deletes the log unless you exported a backup.

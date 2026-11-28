# Practice Finance

Billing, collections, bank reconciliation, expenses and cash flow for a small Chartered Accountant practice. Built with Next.js 15 and Supabase (Postgres, auth, storage).

## What it does

| Area | Features |
| --- | --- |
| Clients | Client master with permanent IDs (CL-0001), several services per client (monthly, quarterly, yearly, one-time), TDS-applicable flag, TAN, GSTIN, opening outstanding and opening advance (lockable once verified) |
| Billing | Pick a month; every service due in it is listed with its fee. Edit any fee before creating drafts (optionally saving it as the new fee). GST is chosen at generation: without GST, exclusive or inclusive, with CGST/SGST or IGST by place of supply |
| Invoices | Drafts are numbered only when issued, in a financial-year series (PREFIX/26-27/176). You can continue an existing series. Issued invoices are locked; cancelling keeps the number. A4 print and PDF download in the layout of the firm's sample invoice |
| Collections | Due Invoices tab: outstanding = total − bank − cash − confirmed TDS. Record full or partial cash, cheque or TDS. Overpayments become advances and are applied to the next invoice automatically. Ageing and WhatsApp reminder links |
| Bank | Bank account master. Import Excel, CSV or PDF statements (ICICI layout, a generic PDF column reader, and optional AI extraction). Every PDF is checked against its running balance. Overlapping statements never import a row twice |
| Reconciliation | Credits are matched to clients by saved UPI IDs, account digits, payer names or keywords, in that order. Unknown credits get suggestions; confirming one can remember the payer, after which all open transactions are re-checked. Amount alone never auto-matches. Non-fee credits (self transfer, loans, family, staff collections) are classified separately and never settle invoices |
| TDS | Import the TRACES 26AS text file or an AIS/26AS spreadsheet, link deductors to clients (by TAN or name), compare with TDS recorded in the books, and book 26AS lines as TDS receipts |
| Expenses | Debits are categorised in the same review queue (and automatically once a payee is remembered). Cash expenses, an employee salary ledger (due vs paid vs advances), and recurring expenses checked against actual payments |
| Reports | Dashboard, monthly cash flow statement and a cash forecast |
| Access | The first account to sign up becomes admin; later sign-ups wait for approval. Staff can record collections and reconcile the bank. Only admins change fees, issue or cancel invoices, see salaries, or edit settings. Every change to money tables is written to an audit log |

## Set up

### 1. Supabase

1. Create a project at [supabase.com](https://supabase.com). Choose the Mumbai region (`ap-south-1`) so data stays in India.
2. Apply the migrations in `supabase/migrations` in order. Either paste each file into **SQL Editor → New query → Run**, or use the CLI:
   ```bash
   npx supabase link --project-ref <your-ref>
   npx supabase db push
   ```
   The migrations create the tables, row-level security, functions, default categories, and the private storage buckets `statements` and `branding`.
3. Under **Authentication → URL configuration**, set the Site URL to your deployed address and add `https://<your-app>/auth/callback` to Redirect URLs (needed for password reset links). Decide whether new sign-ups must confirm their email under **Authentication → Providers → Email**.

### 2. Run locally

```bash
cp .env.example .env.local   # fill in the Supabase URL and anon key
npm install
npm run dev
```

### 3. Deploy

Import the repository into [Vercel](https://vercel.com). Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`, optionally `ANTHROPIC_API_KEY` for PDF statements with unfamiliar layouts or scans, and optionally `RESEND_API_KEY` + `MAIL_FROM` to email invoices. Then deploy.

### 4. First use

1. Sign up. The first account becomes the admin.
2. **Settings:** firm name, address, contact details, GSTIN (when registered), bank details for invoices, and the signature image. Under *Invoice series*, set the last number already used this financial year (for example 175) so numbering continues from it.
3. **Import PracticeFlow** (optional): upload the prototype's JSON backup. Its invoices arrive as drafts; issue them from *Generate invoices*.
4. **Clients:** check each client, tick *TDS applicable* where relevant, and enter opening balances once verified.
5. **Bank accounts:** add ICICI, Canara and any other accounts.
6. Ask staff to sign up, then approve them under **Users**.

## Quarterly routine

1. **Generate invoices** → choose the quarter's first month (Apr, Jul, Oct or Jan), the GST option and the invoice date → adjust any fees → *Create drafts* → check → *Issue selected*.
2. Download or print invoices and send them.
3. Import each account's statement (**Import statement**). Saved mappings post known payers automatically.
4. **Reconcile**: confirm the rest, ticking *remember* so the same payer matches next time.
5. **Due invoices**: record cash and TDS, then send reminders for what is still due.
6. **TDS / 26AS** after each quarter's TDS returns are processed.

## Development

```bash
npm run typecheck
npm run lint
npm test                 # domain logic and PDF rendering
npm run test:db          # applies all migrations to a scratch Postgres and runs the money-flow test
                         # needs PGHOST/PGPORT/PGUSER pointing at a local Postgres 15+
npm run build
```

CI runs all of these on every push.

### Layout

```
supabase/migrations/   schema, RLS, SQL functions (allocation, numbering, matching), seed categories
src/lib/domain/        pure, unit-tested logic: billing, GST, matching, statement parsers, TDS, reports
src/lib/server/        file readers, statement reader, reconciliation runner, invoice PDF
src/app/(app)/         screens and server actions
tests/                 unit tests and the database flow test
```

### Design rules

- Money moves only through SQL functions (`issue_invoices`, `record_receipt`, `record_bank_receipt`, `cancel_invoice`, `set_opening_balances`). Each checks the caller's role and keeps allocations within receipt and invoice totals.
- Receipts are allocated to the oldest open invoice first. Anything left over stays as an advance and is applied automatically when new invoices are issued.
- Automatic matching uses only exact saved identities. Suggestions are always confirmed by a person.
- Only the last 4 digits of bank account numbers are stored. Original statements are kept in a private storage bucket.

## Also included

- Excel client import with a downloadable template, and Excel exports of clients, the GST invoice register (with GSTR-1 B2B and B2C sheets), receipts, dues, bank transactions, cash flow, and a full backup of every table (from Settings).
- One-off invoices from the client page; dated fee changes, so a new fee applies from a chosen month; payment receipt PDFs; emailing invoices (optional); and bulk WhatsApp reminders.
- Undoing a statement import, downloading original statements, and a forgot-password flow.
- Categories and vendors, an audit log viewer, staff assignment ("Only clients I handle"), a profit and loss report, and a menu that works on phones.

## Known limits

- `.xls` (Excel 97) files are not read. Save them as `.xlsx` or `.csv`.
- Scanned PDF statements are read only when `ANTHROPIC_API_KEY` is set, and their rows must still reconcile with the running balance.
- The generic PDF reader has been tested on synthetic layouts. Try real ICICI and Canara statements early.
- Receipt numbers are unique (for example RCPT/26-27/00042) but not a gap-free sequence.
- The app serves one firm.

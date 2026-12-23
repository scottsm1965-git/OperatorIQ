# OperatorIQ

Meeting-to-meeting tracker for boards and committees. Each project (board, committee, business unit) is kept separate. Upload a meeting's files, Claude reads them (including scanned PDFs), builds a since-last-meeting table of key items (no AI narrative), and suggests action items to keep or close.

## How it runs

The same `index.html` runs in two places:

1. **Hosted at dashboard.oiqlabs.com** (Vercel + Supabase + Claude API). `npm run build` copies `index.html` into `public/` and adds `hosted/adapter.js`, which supplies the services the app expects:
   - sign-in, first-login password change and sign-out (Supabase Auth)
   - the database (`public.docs`, one row per document path), with permissions enforced by row level security and a trigger (`supabase/migrations/`)
   - original files in a private Supabase Storage bucket, opened through `/api/file` (short-lived signed links)
   - Claude calls through `/api/claude`, which checks the sign-in and calls the Claude API with the site's key
   - adding people, password resets and removal through `/api/admin-users` (admin only)

   Environment variables (set in Vercel, never committed): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, optional `OIQ_MODEL` (default `claude-opus-5-6`).

   Every push to `main` redeploys the site. Database changes go in a new file under `supabase/migrations/`.

2. **As a Claude artifact** (the original version). There it uses the artifact platform for:

- **db**: projects, meetings, files, extracted page text, action items (read/write restricted to owner and editors)
- **sample** (with images): Claude reads scanned pages and drafts summaries, on the viewer's own Claude plan
- **assets**: stores original PDFs and images

## File support

| Type | How it's read |
| --- | --- |
| PDF with text | pdf.js text layer |
| Scanned PDF / images | each page rendered to two JPEG halves, transcribed by Claude |
| Excel / CSV | SheetJS |
| Word .docx | mammoth |
| Word .doc (legacy) | piece-table parser via SheetJS CFB |
| PowerPoint .pptx | JSZip, slide text and speaker notes |

Legacy `.ppt` is not supported; save as `.pptx` or PDF.

## Data model

```
projects/{pid}
projects/{pid}/meetings/{mid}       date, title, summary{narrative, entries[], proposals}
projects/{pid}/docs/{did}           name, meetingId, status, digest, assetId
projects/{pid}/docs/{did}/pages/{n} text, scanned
projects/{pid}/actions/{aid}        text, owner, status (Active|Done|Closed), dateAdded, dateUpdated, notes
```

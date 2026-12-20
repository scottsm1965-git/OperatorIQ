# OperatorIQ

Meeting-to-meeting tracker for boards and committees. Each project (board, committee, business unit) is kept separate. Upload a meeting's files, Claude reads them (including scanned PDFs), builds a since-last-meeting table of key items (no AI narrative), and suggests action items to keep or close.

## How it runs

The whole app is `index.html`, hosted as a Claude artifact. It uses the artifact platform for:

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

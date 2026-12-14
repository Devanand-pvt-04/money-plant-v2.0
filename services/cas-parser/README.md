# cas-parser

A small Python service that reads PDFs for the app's imports (decision 0010):

- `POST /statement`: a bank or card statement PDF, read by its transaction
  table's shape with pdfplumber (`statement.py`, CAP-5). Any bank whose table
  has a date column, amount columns and a balance column can be read; the
  layouts in `tests/` are the ones with anonymised fixtures. Statements that
  draw their text as pictures (HSBC India) have no text layer; those pages are
  read with Tesseract through `tesserocr`, whose wheel bundles the engine, and
  the English model in `tessdata/eng.traineddata` (tessdata_fast 4.1.0,
  Apache-2.0), decision 0049. Nothing extra is installed on Render.
- `POST /cas`: a CAMS or KFintech CAS, or an NSDL or CDSL statement, read with
  [casparser](https://github.com/codereverser/casparser) (CAP-6, NW-3, NW-5).
- `GET /health`: answers `{"ok": true}`, to wake the service.

Only the `parse-statement` and `parse-cas` edge functions call it, with a
shared token; the app never does. Files and passwords live in memory for one
request and are never stored or logged. The holder's name, address, PAN,
email, phone, nominees and full account or client numbers are dropped before
the response; only the last 4 digits of an account number leave the service.

## Settings

The service reads one environment variable:

| Name | What it is |
| --- | --- |
| `SERVICE_TOKEN` | A long random string, for example from `openssl rand -hex 32`. Without it every call is refused |

The edge functions read two Supabase edge function secrets:

| Name | What it is |
| --- | --- |
| `CAS_SERVICE_URL` | The service's address, such as `https://<name>.onrender.com` |
| `CAS_SERVICE_TOKEN` | The same string as `SERVICE_TOKEN` |

Never put the values in the repo, the app or a log.

## Deploy by hand (Render free plan)

1. In Render, choose **New > Web Service** and pick this repository.
2. Settings: root directory `services/cas-parser`, runtime Python, build
   command `pip install -r requirements.txt`, start command
   `uvicorn main:app --host 0.0.0.0 --port $PORT --no-access-log`, health
   check path `/health`, free plan. Pick the region the privacy policy names.
   Set `PYTHON_VERSION` to `3.12.8`.
3. Turn **Auto-Deploy** off, so a deploy only happens when you start one.
4. Add `SERVICE_TOKEN` as an environment variable (a secret, not in a file).
5. Give the edge functions the address and the same token:
   `npx supabase secrets set CAS_SERVICE_URL=https://<name>.onrender.com CAS_SERVICE_TOKEN=<the same string>`
6. Deploy the functions: `npx supabase functions deploy parse-statement` and
   `npx supabase functions deploy parse-cas`.

The free service sleeps after 15 minutes without requests, so the first import
after a break waits about a minute.

## Test

```
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/python -m pytest
```

The tests build anonymised statement PDFs with reportlab
(`tests/synthetic_*.py`); no real statement is in the repo.

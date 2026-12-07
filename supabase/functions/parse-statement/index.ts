// Parse statement edge function (CAP-5, architecture: statement import).
//
// Forwards the signed-in user's bank or card statement PDF (and its password,
// if any) to the Python parser service and returns its rows: dates, remarks,
// amounts and balances, plus the bank and the account's last 4 digits. Nothing
// is stored. The service's free tier sleeps, so the first call can take a minute.
// At most 20 PDFs an hour per person, shared with the other PDF function
// (_shared/parser-service.ts).

import { serveWithCors } from '../_shared/cors.ts';
import { forwardPdf } from '../_shared/parser-service.ts';

serveWithCors((request) => forwardPdf(request, { path: '/statement', fileName: 'statement.pdf', passwordRequired: false }));

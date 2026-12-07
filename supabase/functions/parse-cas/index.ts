// Parse CAS edge function (CAP-6, NW-3, NW-5, architecture: CAS import).
//
// Forwards the signed-in user's CAS PDF and its password to the Python parser
// service and returns the trimmed holdings: funds from a CAMS or KFintech CAS,
// or demat holdings and NPS from an NSDL or CDSL one. Nothing is stored. The
// app's CAS import screen comes with the investments piece.
// At most 20 PDFs an hour per person, shared with the other PDF function
// (_shared/parser-service.ts).

import { serveWithCors } from '../_shared/cors.ts';
import { forwardPdf } from '../_shared/parser-service.ts';

serveWithCors((request) => forwardPdf(request, { path: '/cas', fileName: 'cas.pdf', passwordRequired: true }));

# Basic Express RAG

Node.js API with exactly two application endpoints: `POST /upload` and `POST /answer`.
Text extracted from uploaded PDFs is split into overlapping chunks and embedded with OpenAI. Questions are
embedded and compared with stored vectors using cosine similarity; the closest
chunks are sent to the OpenAI Responses API to produce an answer with citations.

## Run

Requires Node.js 22.3 or newer. Your existing `.env` is loaded automatically and must
contain `OPENAI_API_KEY`. It is ignored by Git. Optional settings are shown in
`.env.example`; defaults are port `3000`, answer model `gpt-4.1-mini`, and embedding
model `text-embedding-3-small`.

```sh
npm install
npm start
```

Use `npm run dev` for automatic restart on source changes, or `npm test` for tests
with a fake OpenAI client (no API charges).

## Upload

Send one `.pdf` file as multipart form field `file`. Other formats are rejected.
The limits are 1 MiB and 200,000 extracted characters per document.
The PDF must contain extractable text and must not require a password. Scanned
or image-only PDFs need OCR, which is not included.
On Windows PowerShell, use `curl.exe` in place of `curl` below.

```sh
curl -X POST http://localhost:3000/upload -F "file=@notes.pdf"
```

Returns HTTP 201:

```json
{"documentId":"...","filename":"notes.pdf","chunks":3}
```

## Answer

Send JSON with a `question` (maximum 4,000 characters). Optional `topK` controls
the number of retrieved chunks, from 1 to 10, defaulting to 4.

```sh
curl -X POST http://localhost:3000/answer \
  -H "Content-Type: application/json" \
  -d '{"question":"What is the document about?","topK":4}'
```

PowerShell alternative:

```powershell
Invoke-RestMethod http://localhost:3000/answer -Method Post -ContentType 'application/json' -Body '{"question":"What is the document about?"}'
```

The response contains `answer` and `sources`. Each source includes its `citation`
number, `documentId`, `filename`, chunk number, text, and similarity score.
Errors return `{"error":"..."}` with a suitable HTTP status.

## Scope

The index is held in memory (maximum 2,000 chunks), shared by all requests, and
cleared on restart. Multiple uploads accumulate in the same index. DOCX,
images, OCR, persistence, authentication, and per-user document isolation are outside
this basic implementation. The server binds to localhost for local use.

Extracted document text and questions are sent to OpenAI and incur API usage. The answer prompt
instructs the model to use only retrieved excerpts and acknowledge missing
information; check the returned sources when accuracy matters.

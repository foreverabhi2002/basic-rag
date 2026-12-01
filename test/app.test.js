import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { chunkText } from '../src/rag.js';
import { makePdf } from './helpers/pdf.js';

async function fixture(t, { failEmbeddings = false } = {}) {
  const calls = [];
  const client = {
    embeddings: { async create({ input }) {
      if (failEmbeddings) throw new Error('Provider failure');
      return { data: input.map((text, index) => ({
        index, embedding: text.toLowerCase().includes('banana') ? [0, 1] : [1, 0],
      })).reverse() };
    } },
    responses: { async create(request) {
      calls.push(request);
      return { output_text: 'Bananas are yellow. [1]' };
    } },
  };
  const server = createApp(client).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    calls,
    request: (route, options) => fetch(`${base}${route}`, options),
    upload(data, filename = 'notes.pdf') {
      const body = new FormData();
      body.append('file', new Blob([data], { type: 'application/pdf' }), filename);
      return fetch(`${base}/upload`, { method: 'POST', body });
    },
    answer(body) {
      return fetch(`${base}/answer`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
    },
  };
}

test('upload, retrieve the closest source, and generate a cited answer', async (t) => {
  const api = await fixture(t);
  assert.equal((await api.upload(makePdf('Apples are red.'), 'apples.PDF')).status, 201);
  const upload = await api.upload(makePdf('Bananas are yellow.'), 'bananas.pdf');
  assert.equal(upload.status, 201);
  const document = await upload.json();
  assert.equal(document.chunks, 1);
  const response = await api.answer({ question: 'What color are bananas?', topK: 1 });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.answer, 'Bananas are yellow. [1]');
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].documentId, document.documentId);
  assert.equal(result.sources[0].filename, 'bananas.pdf');
  assert.equal(result.sources[0].score, 1);
  assert.equal(result.sources[0].vector, undefined);
  const prompt = JSON.parse(api.calls[0].input);
  assert.equal(prompt.sources[0].text, 'Bananas are yellow.');
  assert.equal(api.calls[0].store, false);
});

test('reject invalid questions and requests before a document is uploaded', async (t) => {
  const api = await fixture(t);
  assert.equal((await api.answer({ question: 'Hello?' })).status, 409);
  for (const body of [{}, { question: ' ' }, { question: 42 }, { question: 'a'.repeat(4001) },
    { question: 'Hello?', topK: 0 }, { question: 'Hello?', topK: 1.5 }]) {
    assert.equal((await api.answer(body)).status, 400);
  }
  assert.equal((await api.request('/answer', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
  })).status, 400);
  assert.equal((await api.request('/health')).status, 404);
  assert.equal((await api.request('/upload')).status, 404);
});

test('reject missing, non-PDF, disguised, corrupt, empty, and oversized uploads', async (t) => {
  const api = await fixture(t);
  assert.equal((await api.request('/upload', { method: 'POST' })).status, 400);
  assert.equal((await api.upload('content', 'file.txt')).status, 415);
  assert.equal((await api.upload(makePdf('Content'), 'file.md')).status, 415);
  assert.equal((await api.upload('Not a PDF', 'file.pdf')).status, 415);
  assert.equal((await api.upload('%PDF-1.4\ncorrupt')).status, 400);
  const empty = await api.upload(makePdf(''));
  assert.equal(empty.status, 422);
  assert.match((await empty.json()).error, /no extractable text/);
  assert.equal((await api.upload(makePdf('a'.repeat(200001)))).status, 413);
  assert.equal((await api.upload('a'.repeat(1024 * 1024 + 1))).status, 413);
  assert.equal((await api.answer({ question: 'Any documents?' })).status, 409);
});

test('failed embeddings leave the index empty and do not expose provider errors', async (t) => {
  const api = await fixture(t, { failEmbeddings: true });
  const response = await api.upload(makePdf('Bananas are yellow.'));
  assert.equal(response.status, 502);
  assert.doesNotMatch(JSON.stringify(await response.json()), /Provider failure/);
  assert.equal((await api.answer({ question: 'Bananas?' })).status, 409);
});

test('chunking preserves coverage and overlap without an extra trailing chunk', () => {
  const text = 'a'.repeat(1100) + 'b'.repeat(1100) + 'c'.repeat(300);
  const chunks = chunkText(text);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].slice(-200), chunks[1].slice(0, 200));
  assert.equal(chunks[0] + chunks.slice(1).map((chunk) => chunk.slice(200)).join(''), text);
  assert.equal(chunkText('a'.repeat(1200)).length, 1);
});

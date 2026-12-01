import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { PDFParse } from 'pdf-parse';
import { createRag, HttpError } from './rag.js';

export function createApp(client, options) {
  const app = express();
  const rag = createRag(client, options);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 1024 * 1024, files: 1, fields: 0, parts: 1 },
    fileFilter(_req, file, callback) {
      const extension = path.extname(file.originalname).toLowerCase();
      if (extension !== '.pdf') {
        return callback(new HttpError(415, 'Only PDF files are supported.'));
      }
      callback(null, true);
    },
  });

  app.disable('x-powered-by');

  app.post('/upload', upload.single('file'), async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Provide one file using the multipart field "file".');
    if (req.file.buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new HttpError(415, 'The uploaded file must be a valid PDF.');
    }
    const parser = new PDFParse({ data: req.file.buffer });
    let text;
    try {
      const result = await parser.getText();
      text = result.pages.map((page) => page.text).join('\n\n').trim();
    } catch {
      throw new HttpError(400, 'Unable to read the PDF. Upload a valid PDF without password protection.');
    } finally {
      await parser.destroy();
    }
    if (!text) throw new HttpError(422, 'The PDF has no extractable text. Scanned PDFs require OCR, which is not supported.');
    if (text.length > 200000) throw new HttpError(413, 'The PDF exceeds 200,000 extracted characters.');
    res.status(201).json(await rag.upload(text, req.file.originalname));
  });

  app.post('/answer', express.json({ limit: '16kb' }), async (req, res) => {
    const question = req.body?.question;
    const topK = req.body?.topK ?? 4;
    if (typeof question !== 'string' || !question.trim() || question.length > 4000) {
      throw new HttpError(400, 'question must be a non-empty string of at most 4,000 characters.');
    }
    if (!Number.isInteger(topK) || topK < 1 || topK > 10) {
      throw new HttpError(400, 'topK must be an integer from 1 to 10.');
    }
    res.json(await rag.answer(question.trim(), topK));
  });

  app.use((_req, res) => res.status(404).json({ error: 'Endpoint not found.' }));
  app.use((error, _req, res, _next) => {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if (error instanceof multer.MulterError) {
      const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      return res.status(status).json({ error: 'Upload one file of at most 1 MiB using the field "file".' });
    }
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.' });
    // Do not log provider messages or request bodies, which may contain sensitive data.
    console.error('Request failed:', { name: error.name, status: error.status });
    res.status(502).json({ error: 'Unable to process the request. Check server connectivity and OpenAI API access.' });
  });
  return app;
}

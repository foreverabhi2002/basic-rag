import OpenAI from 'openai';
import { createApp } from './app.js';

if (!process.env.OPENAI_API_KEY?.trim()) {
  console.error('Set OPENAI_API_KEY in .env before starting the server.');
  process.exit(1);
}

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('PORT must be an integer between 1 and 65535.');
  process.exit(1);
}

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 30000, maxRetries: 2 });
const app = createApp(client, {
  model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
  embeddingModel: process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small',
});

const server = app.listen(port, '127.0.0.1', () => {
  console.log(`RAG API listening at http://localhost:${port}`);
});
server.on('error', (error) => {
  console.error('Server failed to start:', error.code);
  process.exitCode = 1;
});

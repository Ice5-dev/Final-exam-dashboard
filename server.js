import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { openSupabaseStore } from './supabase-store.js';

const maxBodyBytes = 128 * 1024;
const staticFiles = new Map(Object.entries({
  '/': ['index.html', 'text/html'],
  '/styles.css': ['styles.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
}));

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function validatedText(value, label, maxLength, required = true) {
  const cleaned = typeof value === 'string' ? value.trim() : '';
  if (required && !cleaned) throw new RequestError(400, `${label} is required.`);
  if (cleaned.length > maxLength) {
    throw new RequestError(400, `${label} must be ${maxLength} characters or fewer.`);
  }
  return cleaned;
}

function startOfWeek(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new RequestError(400, 'Choose a valid date for the week.');
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value || value < '1900-01-01') {
    throw new RequestError(400, 'Choose a valid date for the week.');
  }
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}

function validatedTool(tool, index) {
  const label = `Tool ${index + 1}`;
  const name = validatedText(tool?.name, `${label} name`, 120);
  const description = validatedText(tool.description, `${label} description`, 1500);
  const inputLink = validatedText(tool.link, `${label} link`, 500, false);
  let link = '';
  if (inputLink) {
    const url = URL.parse(inputLink);
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new RequestError(400, `${label} link must be a valid http or https URL.`);
    }
    link = url.href;
  }
  const rating = tool.rating;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new RequestError(400, `Choose a rating from 1 to 5 for ${name}.`);
  }
  return { name, description, link, rating };
}

function validatedEntry(body) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.tools) || body.tools.length > 10) {
    throw new RequestError(400, 'Submit a check-in with up to 10 tool evaluations.');
  }
  if (typeof body.id !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(body.id)) {
    throw new RequestError(400, 'The check-in has an invalid submission ID.');
  }
  return {
    id: body.id.toLowerCase(),
    name: validatedText(body.name, 'Your name', 100),
    department: validatedText(body.department, 'Team or department', 100),
    week: startOfWeek(body.week),
    accomplishments: validatedText(body.accomplishments, 'Weekly accomplishments', 4000),
    goals: validatedText(body.goals, 'Goals for the upcoming week', 4000),
    blockers: validatedText(body.blockers, 'Major challenges or blockers', 4000, false),
    tools: body.tools.map(validatedTool),
  };
}

async function readJson(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'Submit the check-in as JSON.');
  }
  if (Number(request.headers['content-length']) > maxBodyBytes) {
    request.resume();
    throw new RequestError(413, 'This check-in is too large.');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > maxBodyBytes) {
      request.resume();
      throw new RequestError(413, 'This check-in is too large.');
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, 'The check-in could not be read.');
  }
}

function openSqliteStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(resolve(dataDir, 'check-ins.db'));
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS check_ins (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      department TEXT NOT NULL,
      week TEXT NOT NULL,
      accomplishments TEXT NOT NULL,
      goals TEXT NOT NULL,
      blockers TEXT NOT NULL,
      tools TEXT NOT NULL CHECK (json_valid(tools)),
      submitted_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS check_ins_by_submission ON check_ins (submitted_at DESC, id DESC);
  `);
  const insert = db.prepare(`
    INSERT INTO check_ins (id, name, department, week, accomplishments, goals, blockers, tools, submitted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO NOTHING
  `);
  const get = db.prepare('SELECT * FROM check_ins WHERE id = ?');
  const list = db.prepare('SELECT * FROM check_ins ORDER BY submitted_at DESC, id DESC');
  const deserialize = ({ tools, submitted_at, ...row }) => ({ ...row, tools: JSON.parse(tools), submittedAt: submitted_at });

  return {
    save(entry) {
      const { id, name, department, week, accomplishments, goals, blockers, tools } = entry;
      const { changes } = insert.run(id, name, department, week, accomplishments, goals, blockers, JSON.stringify(tools), new Date().toISOString());
      return { entry: deserialize(get.get(id)), created: changes === 1 };
    },
    list: () => list.all().map(deserialize),
    close: () => db.close(),
  };
}

function csvCell(value) {
  const text = String(value ?? '');
  // Prevent submitted text from becoming a formula when opened in a spreadsheet.
  const escaped = /^[\s\uFEFF]*[=+\-@]/u.test(text) ? `'${text}` : text;
  return `"${escaped.replaceAll('"', '""')}"`;
}

function entriesCsv(entries) {
  const rows = [[
    'Submission ID', 'Submitted at (UTC)', 'Week starting Monday', 'Name', 'Team or department',
    'Weekly accomplishments', 'Goals for the upcoming week', 'Major challenges / blockers',
    'Tool or technology', 'Description', 'Link', 'Rating (1–5)',
  ]];
  for (const entry of entries) {
    const fields = [entry.id, entry.submittedAt, entry.week, entry.name, entry.department, entry.accomplishments, entry.goals, entry.blockers];
    const tools = entry.tools.length ? entry.tools : [{}];
    for (const tool of tools) rows.push([...fields, tool.name, tool.description, tool.link, tool.rating]);
  }
  return '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function send(response, status, type, body, headers = {}) {
  response.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, ...headers });
  response.end(body);
}

function json(response, status, body) {
  send(response, status, 'application/json', JSON.stringify(body));
}

function hash(value) {
  return createHash('sha256').update(value).digest();
}

export function createApp({ dataDir, password = '', supabaseUrl = '', supabaseSecretKey = '', fetchImpl }) {
  const url = supabaseUrl.trim();
  const secretKey = supabaseSecretKey.trim();
  if (Boolean(url) !== Boolean(secretKey)) {
    throw new Error('Set both SUPABASE_URL and SUPABASE_SECRET_KEY to use Supabase storage.');
  }
  if (url && !password.trim()) {
    throw new Error('Set APP_PASSWORD to protect the shared dashboard when using Supabase storage.');
  }
  const store = url ? openSupabaseStore({ url, secretKey, fetchImpl }) : openSqliteStore(dataDir);
  const expected = password ? hash(`Basic ${Buffer.from(`team:${password}`).toString('base64')}`) : null;

  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      if (expected && !timingSafeEqual(hash(request.headers.authorization ?? ''), expected)) {
        response.setHeader('WWW-Authenticate', 'Basic realm="Weekly Check-ins", charset="UTF-8"');
        throw new RequestError(401, 'Enter the team username and dashboard password.');
      }

      const { pathname } = new URL(request.url, 'http://localhost');
      if (pathname === '/api/entries') {
        if (request.method === 'GET') return json(response, 200, { entries: await store.list() });
        if (request.method === 'POST') {
          const submission = validatedEntry(await readJson(request));
          const { entry, created } = await store.save(submission);
          const { submittedAt, ...savedSubmission } = entry;
          if (!created && !isDeepStrictEqual(savedSubmission, submission)) {
            throw new RequestError(409, 'This check-in was already submitted. Refresh before starting another.');
          }
          return json(response, created ? 201 : 200, { entry });
        }
        response.setHeader('Allow', 'GET, POST');
        throw new RequestError(405, 'This action is unavailable.');
      }
      if (pathname === '/api/export.csv' && request.method === 'GET') {
        return send(response, 200, 'text/csv', entriesCsv(await store.list()), {
          'Content-Disposition': 'attachment; filename="weekly-check-ins.csv"',
        });
      }
      const file = staticFiles.get(pathname);
      if (file && ['GET', 'HEAD'].includes(request.method)) {
        const [name, type] = file;
        const body = readFileSync(new URL(`./public/${name}`, import.meta.url));
        return send(response, 200, type, request.method === 'HEAD' ? undefined : body, { 'Content-Length': body.length });
      }
      throw new RequestError(404, 'This page could not be found.');
    } catch (error) {
      if (error instanceof RequestError) return json(response, error.status, { error: error.message });
      console.error(error);
      json(response, 500, { error: 'The server could not complete this request. Please try again.' });
    }
  });
  if (store.close) server.once('close', store.close);
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 3000);
  const dataDir = process.env.DATA_DIR || fileURLToPath(new URL('./data', import.meta.url));
  const server = createApp({
    dataDir,
    password: process.env.APP_PASSWORD,
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseSecretKey: process.env.SUPABASE_SECRET_KEY,
  });
  server.listen(port, host, () => console.log(`Weekly Check-ins is listening at http://${host}:${server.address().port}`));
  process.once('SIGINT', () => server.close());
  process.once('SIGTERM', () => server.close());
}

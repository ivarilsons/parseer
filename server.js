import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { convertDocument } from './lib/conversion.js';
import { validateXml } from './lib/schema.js';

const maxDocumentBytes = 1024 * 1024;
const maxRequestBytes = 12 * maxDocumentBytes + 1024;
const formats = new Set(['xml', 'json', 'yaml']);
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
]);

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

async function readRequest(request) {
  const mediaType = request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (mediaType !== 'application/json') {
    request.resume();
    throw new RequestError(415, 'Send the request body as application/json.');
  }

  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxRequestBytes) {
      request.resume();
      throw new RequestError(413, 'The request is too large.');
    }
    chunks.push(chunk);
  }

  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    return JSON.parse(decoder.decode(Buffer.concat(chunks, size)));
  } catch {
    throw new RequestError(400, 'The request body must be valid JSON encoded as UTF-8.');
  }
}

async function readDocumentRequest(request) {
  const body = await readRequest(request);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new RequestError(400, 'The request body must be a JSON object.');
  }

  const { input, xsd = '' } = body;
  if (typeof input !== 'string' || !input.trim()) {
    throw new RequestError(400, 'Enter a document.');
  }
  if (typeof xsd !== 'string') {
    throw new RequestError(400, 'The XSD must be provided as text.');
  }
  if (Buffer.byteLength(input) > maxDocumentBytes || Buffer.byteLength(xsd) > maxDocumentBytes) {
    throw new RequestError(413, 'The document and XSD must each be 1 MiB or smaller.');
  }
  return { ...body, xsd };
}

async function convert(request, response) {
  const { sourceFormat, targetFormat, input, xsd, representation = 'tree' } =
    await readDocumentRequest(request);
  if (!formats.has(sourceFormat) || !formats.has(targetFormat) || sourceFormat === targetFormat) {
    throw new RequestError(400, 'Choose two different formats from XML, JSON, and YAML.');
  }
  if (representation !== 'tree' && representation !== 'compact') {
    throw new RequestError(400, 'Choose a tree or compact representation.');
  }

  const validated = Boolean(xsd.trim());
  if (validated && sourceFormat !== 'xml' && targetFormat !== 'xml') {
    throw new RequestError(400, 'XSD validation requires an XML input or output.');
  }

  let output;
  try {
    const result = convertDocument(sourceFormat, targetFormat, input, representation);
    output = result.output;
    if (validated) await validateXml(result.xml, xsd);
  } catch (error) {
    throw new RequestError(422, error.message);
  }

  sendJson(response, 200, { output, validated });
}

async function validate(request, response) {
  const { input, xsd } = await readDocumentRequest(request);
  if (!xsd.trim()) throw new RequestError(400, 'Enter an XSD schema to validate the XML.');

  try {
    await validateXml(input, xsd);
  } catch (error) {
    throw new RequestError(422, error.message);
  }

  sendJson(response, 200, { validated: true });
}

const apiRoutes = new Map([
  ['/api/convert', convert],
  ['/api/validate', validate],
]);

async function handleRequest(request, response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; '));

  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    const apiRoute = apiRoutes.get(pathname);
    if (apiRoute) {
      if (request.method === 'POST') {
        await apiRoute(request, response);
        return;
      }
      response.setHeader('Allow', 'POST');
      throw new RequestError(405, 'Use POST for this endpoint.');
    }

    const file = staticFiles.get(pathname);
    if (!file) throw new RequestError(404, 'Page not found.');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD');
      throw new RequestError(405, 'Use GET or HEAD for this page.');
    }

    const [filename, contentType] = file;
    let content;
    try {
      content = await readFile(new URL(`./public/${filename}`, import.meta.url));
    } catch (error) {
      if (error.code === 'ENOENT') throw new RequestError(404, 'File not found.');
      throw error;
    }
    response.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': content.length,
      'Cache-Control': 'no-cache',
    });
    response.end(request.method === 'HEAD' ? undefined : content);
  } catch (error) {
    if (response.destroyed) return;
    if (error instanceof RequestError) {
      if (error.status === 413) response.setHeader('Connection', 'close');
      sendJson(response, error.status, { error: error.message });
      return;
    }
    console.error(error);
    sendJson(response, 500, { error: 'An unexpected server error occurred.' });
  }
}

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const server = createServer(handleRequest);

server.listen(port, host, () => {
  const { address, family, port: boundPort } = server.address();
  const displayHost = family === 'IPv6' ? `[${address}]` : address;
  console.log(`Parseer is running at http://${displayHost}:${boundPort}`);
});

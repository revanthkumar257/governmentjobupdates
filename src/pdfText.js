'use strict';

const zlib = require('node:zlib');

function unescapePdfLiteral(str) {
  return str
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

function extractStringsFromContentStream(content) {
  const parts = [];
  // Match Tj strings: (text) Tj
  const tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
  let m;
  while ((m = tjRegex.exec(content)) !== null) {
    parts.push(unescapePdfLiteral(m[1]));
  }
  // Match TJ arrays: [(text) -10 (more)] TJ
  const tjArrRegex = /\[([^\]]+)\]\s*TJ/g;
  while ((m = tjArrRegex.exec(content)) !== null) {
    const inner = m[1];
    const litRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let s;
    const chunk = [];
    while ((s = litRegex.exec(inner)) !== null) chunk.push(unescapePdfLiteral(s[1]));
    if (chunk.length) parts.push(chunk.join(''));
  }
  return parts.join(' ');
}

/**
 * Lightweight zero-dependency PDF text extractor (handles uncompressed and FlateDecode streams).
 * Designed for pulling dates, vacancies, qualifications, age & fee from official govt PDF notices.
 */
function extractTextFromPdfBuffer(buffer, { maxStreams = 50, maxChars = 18000 } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return '';
  if (buffer.slice(0, 5).toString('latin1') !== '%PDF-') return '';

  const raw = buffer.toString('latin1');
  const pieces = [];
  let cursor = 0;
  let streamsRead = 0;
  let totalChars = 0;

  while (streamsRead < maxStreams && totalChars < maxChars) {
    const streamIdx = raw.indexOf('stream', cursor);
    if (streamIdx === -1) break;

    // Check dictionary preceding `stream` to see if FlateDecode is used
    const dictStart = Math.max(0, streamIdx - 400);
    const dict = raw.slice(dictStart, streamIdx);
    let dataStart = streamIdx + 6;
    if (raw[dataStart] === '\r' && raw[dataStart + 1] === '\n') dataStart += 2;
    else if (raw[dataStart] === '\n' || raw[dataStart] === '\r') dataStart += 1;
    else { cursor = dataStart; continue; }

    const endIdx = raw.indexOf('endstream', dataStart);
    if (endIdx === -1) break;

    cursor = endIdx + 9;
    streamsRead += 1;

    // Trim trailing newline before endstream
    let dataEnd = endIdx;
    while (dataEnd > dataStart && (raw[dataEnd - 1] === '\n' || raw[dataEnd - 1] === '\r')) dataEnd -= 1;

    let streamText = '';
    const sliceBuf = buffer.subarray(dataStart, dataEnd);
    if (sliceBuf.length === 0 || sliceBuf.length > 512 * 1024) continue;

    try {
      if (/\/FlateDecode\b/.test(dict)) {
        streamText = zlib.inflateSync(sliceBuf).toString('latin1');
      } else if (!/\/DCTDecode|\/JPXDecode|\/CCITTFaxDecode/.test(dict)) {
        streamText = sliceBuf.toString('latin1');
      }
    } catch {
      continue;
    }

    if (!streamText || !/\bT[jJ]\b/.test(streamText)) continue;
    const extracted = extractStringsFromContentStream(streamText);
    if (extracted.trim()) {
      pieces.push(extracted);
      totalChars += extracted.length;
    }
  }

  return pieces
    .join(' ')
    .replace(/[^\x20-\x7E\n₹]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
}

async function fetchPdfText(url, userAgent, { timeoutMs = 6000, maxBytes = 1500000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': userAgent, Accept: 'application/pdf,*/*;q=0.5' },
      signal: controller.signal,
    });
    if (!res.ok) return { text: '', lastModified: null };
    const len = Number(res.headers.get('content-length') || 0);
    if (len && len > maxBytes) return { text: '', lastModified: res.headers.get('last-modified') };
    const arr = await res.arrayBuffer();
    if (arr.byteLength > maxBytes) return { text: '', lastModified: res.headers.get('last-modified') };
    return {
      text: extractTextFromPdfBuffer(Buffer.from(arr)),
      lastModified: res.headers.get('last-modified') || null,
    };
  } catch {
    return { text: '', lastModified: null };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  extractTextFromPdfBuffer,
  fetchPdfText,
};

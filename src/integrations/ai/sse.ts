/**
 * Shared SSE chunk reader (04.4): both streaming adapters parse the same
 * `data:` framed JSON stream. One implementation keeps the framing rules
 * (keep-alives, [DONE], malformed lines) consistent.
 */

export interface SseChunk {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
  usageMetadata?: Record<string, number>;
  modelVersion?: string;
}

import { McpPlatformError } from '../../engine/errors.js';

/** Maximum buffered characters for an unterminated SSE frame (~4 MB in memory). */
export const MAX_SSE_BUFFER_CHARS = 2 * 1024 * 1024;

/** Read a `data:` SSE body into parsed JSON chunks, invoking `onChunk` for each. */
export async function consumeSseChunks(
  body: ReadableStream<Uint8Array>,
  onChunk: (chunk: SseChunk) => void,
): Promise<SseChunk[]> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const chunks: SseChunk[] = [];
  let buffer = '';
  const processLine = (raw: string): void => {
    const line = raw.trim();
    if (!line.startsWith('data:')) return;
    const json = line.slice(5).trim();
    if (!json || json === '[DONE]') return;
    try {
      const parsed = JSON.parse(json) as SseChunk;
      chunks.push(parsed);
      onChunk(parsed);
    } catch (err) {
      // Propagate errors thrown by the onChunk callback; ignore malformed JSON.
      if (!(err instanceof SyntaxError)) throw err;
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > MAX_SSE_BUFFER_CHARS) {
        throw new McpPlatformError('UPSTREAM_ERROR', 'SSE stream frame exceeds the maximum buffer size.', { retryable: false });
      }
      let sep = buffer.indexOf('\n');
      while (sep >= 0) {
        const line = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 1);
        processLine(line);
        sep = buffer.indexOf('\n');
      }
    }
    buffer += decoder.decode();
    if (buffer.length > 0) {
      for (const line of buffer.split('\n')) processLine(line);
    }
  } catch (err) {
    await reader.cancel().catch(() => undefined);
    throw err;
  } finally {
    reader.releaseLock();
  }
  return chunks;
}

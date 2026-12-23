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

/** Read a `data:` SSE body into parsed JSON chunks, invoking `onChunk` for each. */
export async function consumeSseChunks(
  body: ReadableStream<Uint8Array>,
  onChunk: (chunk: SseChunk) => void,
): Promise<SseChunk[]> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const chunks: SseChunk[] = [];
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep = buffer.indexOf('\n');
    while (sep >= 0) {
      const line = buffer.slice(0, sep).trim();
      buffer = buffer.slice(sep + 1);
      if (line.startsWith('data:')) {
        const json = line.slice(5).trim();
        if (json && json !== '[DONE]') {
          try {
            const parsed = JSON.parse(json) as SseChunk;
            chunks.push(parsed);
            onChunk(parsed);
          } catch {
            // ignore malformed keep-alive lines
          }
        }
      }
      sep = buffer.indexOf('\n');
    }
  }
  return chunks;
}

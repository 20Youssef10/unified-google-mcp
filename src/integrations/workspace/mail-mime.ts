/**
 * Single raw RFC 5322 MIME builder shared by every Gmail send/draft tool
 * (S-01). Header values are stripped of CR/LF so a caller-supplied subject,
 * recipient or Cc/Bcc can never inject additional header lines.
 */
export interface RawMimeInput {
  to: string;
  subject?: string;
  body: string;
  cc?: string;
  bcc?: string;
  inReplyToHeader?: string;
}

/** Remove CR/LF and control characters from a header value. */
function headerValue(value: string): string {
  const withoutNewlines = value.replace(/[\r\n]+/g, ' ');
  let clean = '';
  for (const ch of withoutNewlines) {
    const code = ch.charCodeAt(0);
    if (code >= 32 && code !== 127) clean += ch;
  }
  return clean;
}

/** RFC 2047 encoded-word helper for non-ASCII subjects (whole code points, ≤75 chars/word). */
function encodeSubjectHeader(value: string): string {
  const clean = headerValue(value);
  if (!/[^\x20-\x7E]/.test(clean)) return clean;
  const words: string[] = [];
  let chunk = '';
  let chunkBytes = 0;
  for (const ch of clean) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    // 45 input bytes → 60 base64 chars; "=?UTF-8?B?" + 60 + "?=" = 72 chars (< 75).
    if (chunk && chunkBytes + chBytes > 45) {
      words.push(`=?UTF-8?B?${Buffer.from(chunk, 'utf8').toString('base64')}?=`);
      chunk = '';
      chunkBytes = 0;
    }
    chunk += ch;
    chunkBytes += chBytes;
  }
  if (chunk) words.push(`=?UTF-8?B?${Buffer.from(chunk, 'utf8').toString('base64')}?=`);
  return words.join(' ');
}

export function buildRawMime(input: RawMimeInput): string {
  const headers: string[] = [
    `To: ${headerValue(input.to)}`,
    `Subject: ${encodeSubjectHeader(input.subject ?? '')}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
  ];
  if (input.cc) {
    headers.push(`Cc: ${headerValue(input.cc)}`);
  }
  if (input.bcc) {
    headers.push(`Bcc: ${headerValue(input.bcc)}`);
  }
  if (input.inReplyToHeader) {
    const replyTo = headerValue(input.inReplyToHeader);
    headers.push(`In-Reply-To: ${replyTo}`);
    headers.push(`References: ${replyTo}`);
  }
  return [...headers, '', input.body].join('\r\n');
}

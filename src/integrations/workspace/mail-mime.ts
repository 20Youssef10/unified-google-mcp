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

export function buildRawMime(input: RawMimeInput): string {
  const headers: string[] = [
    `To: ${headerValue(input.to)}`,
    `Subject: ${headerValue(input.subject ?? '')}`,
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

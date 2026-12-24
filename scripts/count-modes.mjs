import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { deriveCounts } from './derive-counts.mjs';

async function count(readOnly) {
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['dist/index.js'],
    // P1 #6: enable the opt-in Cloud write families so the count covers the full
    // documented catalogue (they are off by default for safety).
    env: {
      ...process.env,
      READ_ONLY: readOnly,
      LOG_LEVEL: 'error',
      MCP_CLOUD_SECRET_WRITE: 'true',
      MCP_CLOUD_IAM_KEY_WRITE: 'true',
      MCP_FIREBASE_CRASHLYTICS_ALPHA: 'true',
    },
  });
  const client = new Client({ name: 'count', version: '0.0.0' });
  await client.connect(transport);
  const { tools } = await client.listTools();
  await client.close();
  return tools.length;
}

// P2-12: derive expected counts from the built registry instead of literals.
const optInEnv = {
  READ_ONLY: 'false',
  LOG_LEVEL: 'error',
  MCP_CLOUD_SECRET_WRITE: 'true',
  MCP_CLOUD_IAM_KEY_WRITE: 'true',
  MCP_FIREBASE_CRASHLYTICS_ALPHA: 'true',
};
const expectedReadOnly = await deriveCounts({ ...optInEnv, READ_ONLY: 'true' });
const expectedWrite = await deriveCounts(optInEnv);

const readCount = await count('true');
const writeCount = await count('false');
console.log('READ_ONLY=true :', readCount, 'tools (derived', expectedReadOnly.total + ')');
console.log('READ_ONLY=false:', writeCount, 'tools (derived', expectedWrite.total + ')');
if (readCount !== expectedReadOnly.total || writeCount !== expectedWrite.total) {
  console.error(
    `FAIL: expected ${expectedReadOnly.total} read-only / ${expectedWrite.total} write-enabled tools, got ${readCount}/${writeCount}`,
  );
  process.exitCode = 1;
}
if (readCount < 200 || writeCount <= readCount) {
  console.error('FAIL: derived counts failed basic sanity bounds.');
  process.exitCode = 1;
}

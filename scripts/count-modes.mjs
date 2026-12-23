import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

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

// Info I-04: assert the documented counts instead of only printing them.
const readCount = await count('true');
const writeCount = await count('false');
console.log('READ_ONLY=true :', readCount, 'tools');
console.log('READ_ONLY=false:', writeCount, 'tools');
// I-04: assert the documented counts (332 read-only, 715 write-enabled).
const EXPECTED_READ = 332;
const EXPECTED_WRITE = 715;
if (readCount !== EXPECTED_READ || writeCount !== EXPECTED_WRITE) {
  console.error(`FAIL: expected ${EXPECTED_READ} read-only / ${EXPECTED_WRITE} write-enabled tools, got ${readCount}/${writeCount}`);
  process.exitCode = 1;
}

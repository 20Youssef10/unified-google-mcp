import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
async function count(readOnly) {
  const transport = new StdioClientTransport({
    command: process.execPath, args: ['dist/index.js'],
    env: { ...process.env, READ_ONLY: readOnly, LOG_LEVEL: 'error' },
  });
  const client = new Client({ name: 'count', version: '0.0.0' });
  await client.connect(transport);
  const { tools } = await client.listTools();
  await client.close();
  return tools.length;
}
console.log('READ_ONLY=true :', await count('true'), 'tools');
console.log('READ_ONLY=false:', await count('false'), 'tools');

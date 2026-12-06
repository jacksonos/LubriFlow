// Platform CLI: creates a tenant, its first branch and the owner user.
// Usage: tsx scripts/tenant-create.ts --legal-name ... --trade-name ... --ruc ... \
//   --branch-name ... [--branch-address ...] --owner-name ... --owner-email ... \
//   [--owner-password ...] [--test]
// Without --owner-password the password is read from a hidden TTY prompt.
// --test uses TEST_DATABASE_MIGRATOR_URL instead of DATABASE_MIGRATOR_URL.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import pg from 'pg';

const root = resolve(import.meta.dirname, '..');
for (const f of ['.env', '../../.env']) {
  const p = resolve(root, f);
  if (existsSync(p)) process.loadEnvFile(p);
}

const { CreateTenantError, createTenant } = await import('../src/platform/create-tenant.js');

function fail(msg: string): never {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

function promptHidden(label: string): Promise<string> {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) {
    fail('no --owner-password given and stdin is not a TTY; cannot prompt for a password.');
  }
  return new Promise((res) => {
    stderr.write(label);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          stderr.write('\n');
          return res(value);
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          stderr.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

// pnpm forwards a literal `--` before script flags; drop it.
const argv = process.argv.slice(2).filter((a, i) => !(i === 0 && a === '--'));

const { values } = parseArgs({
  args: argv,
  options: {
    'legal-name': { type: 'string' },
    'trade-name': { type: 'string' },
    ruc: { type: 'string' },
    'branch-name': { type: 'string' },
    'branch-address': { type: 'string' },
    'owner-name': { type: 'string' },
    'owner-email': { type: 'string' },
    'owner-password': { type: 'string' },
    test: { type: 'boolean', default: false },
  },
  strict: true,
});

const required = [
  'legal-name',
  'trade-name',
  'ruc',
  'branch-name',
  'owner-name',
  'owner-email',
] as const;
const missing = required.filter((k) => !values[k]);
if (missing.length) fail(`missing required option(s): ${missing.map((m) => `--${m}`).join(', ')}`);

const varName = values.test ? 'TEST_DATABASE_MIGRATOR_URL' : 'DATABASE_MIGRATOR_URL';
const url = process.env[varName];
if (!url) fail(`${varName} is not set`);

const ownerPassword = values['owner-password'] ?? (await promptHidden('Owner password: '));

const pool = new pg.Pool({ connectionString: url });
try {
  const created = await createTenant(pool, {
    legalName: values['legal-name']!,
    tradeName: values['trade-name']!,
    ruc: values.ruc!,
    branchName: values['branch-name']!,
    branchAddress: values['branch-address'],
    ownerName: values['owner-name']!,
    ownerEmail: values['owner-email']!,
    ownerPassword,
  });
  console.log('Tenant created.');
  console.log(`  tenant_id:     ${created.tenantId}`);
  console.log(`  branch_id:     ${created.branchId}`);
  console.log(`  owner_user_id: ${created.ownerUserId}`);
} catch (e) {
  if (e instanceof CreateTenantError) fail(e.message);
  throw e;
} finally {
  await pool.end();
}

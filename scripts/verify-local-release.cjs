const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const installerTests = [
  'tests/installer.test.ts',
  'tests/installer-database-safety.test.ts',
  'tests/installer-postgres.test.ts',
  'tests/installer-postgres-promotion.test.ts',
  'tests/linux-postgres-recovery.test.ts',
];
const postgresTests = [
  'tests/postgres/bootstrap.test.ts',
  'tests/postgres/production-migrations.test.ts',
  'tests/postgres/opening-backup.test.ts',
  'tests/postgres/promotion.test.ts',
  'tests/postgres/recovery-jobs.test.ts',
  'tests/postgres/recovery-quarantine.test.ts',
];

function verify() {
  if (process.argv.length !== 2) throw Error('Configure the test connection and workspace through environment variables.');
  let database;
  try {
    database = new URL(process.env.REPAID_PG_TEST_ADMIN_URL ?? '');
  } catch {
    throw Error('Set REPAID_PG_TEST_ADMIN_URL to a dedicated loopback PostgreSQL test service.');
  }
  if (!['postgres:', 'postgresql:'].includes(database.protocol)
      || !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname)
      || database.pathname !== '/postgres' || database.search || database.hash) {
    throw Error('Use the postgres maintenance database on a dedicated loopback test cluster.');
  }
  const configuredWorkspace = process.env.REPAID_TEST_WORKSPACE;
  if (!configuredWorkspace || !fs.existsSync(configuredWorkspace)) {
    throw Error('Set REPAID_TEST_WORKSPACE to an existing directory outside the checkout.');
  }
  const repo = fs.realpathSync('.');
  const workspace = fs.realpathSync(configuredWorkspace);
  const relative = path.relative(repo, workspace);
  if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
    throw Error('Use a verification workspace outside the checkout.');
  }
  const runDirectory = fs.mkdtempSync(path.join(workspace, 'repaid-release-'));
  const allowed = /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMFILES(?:\(X86\))?|NUMBER_OF_PROCESSORS|LANG|LC_ALL|CHROME_PATH|REPAID_RESTIC_BIN|REPAID_PG_(?:DUMP|RESTORE|PSQL)_BIN)$/i;
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => allowed.test(name)));
  Object.assign(env, {
    REPAID_PG_TEST_ADMIN_URL: database.toString(),
    REPAID_TEST_WORKSPACE: runDirectory,
    TEMP: runDirectory,
    TMP: runDirectory,
    TMPDIR: runDirectory,
    NEXT_TELEMETRY_DISABLED: '1',
    PG_HTTP_DEV: '0',
    PG_HTTP_PRODUCTION: '1',
    PG_HTTP_BROWSER: '1',
    PG_HTTP_ROUTE_AUDIT: '1',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'safe.directory',
    GIT_CONFIG_VALUE_0: repo.replaceAll('\\', '/'),
  });

  function run(label, args) {
    console.log('\n' + label);
    const result = spawnSync(process.execPath, args, {env, stdio: 'inherit', windowsHide: true});
    if (result.status !== 0) throw Error(label + ' failed. See the preceding output.');
  }

  console.log('Local verification workspace: ' + runDirectory);
  if (process.platform === 'linux') postgresTests.push('tests/postgres/linux-recovery.test.ts');
  run('Installer, recovery validation and promotion state', [
    '--import', 'tsx', '--import', './scripts/test-environment.cjs',
    '--test', '--test-concurrency=1', ...installerTests,
  ]);
  run('Disposable PostgreSQL migration and recovery', ['--import', 'tsx', 'scripts/test-postgres.ts', ...postgresTests]);
  run('Fresh production build and browser acceptance', ['--import', 'tsx', 'scripts/postgres-http-acceptance.ts']);
  console.log('\nLocal release verification passed.');
  if (process.platform !== 'linux') console.log('Linux encrypted Restic backup and restore: not run on this OS.');
  console.log('Host installation and live activation: outside this local verification.');
}

try {
  verify();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

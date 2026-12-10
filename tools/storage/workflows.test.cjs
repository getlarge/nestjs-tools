const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { localEnv, emulatorEnv } = require('../../packages/file-storage/test/fixtures/emulator-config.cjs');
const AsyncFunction = Object.getPrototypeOf(async function () {
  return undefined;
}).constructor;

// Execute the actual inline workflow logic with API doubles. No maintained copy
// of the security decisions, and no YAML package required by the test runner.
function scripts(name) {
  const yaml = readFileSync(resolve(__dirname, `../../.github/workflows/storage-live-${name}.yml`), 'utf8');
  return [...yaml.matchAll(/ {10}script: \|\n((?: {12}[^\n]*\n|\n)+)/g)].map(
    (match) => new AsyncFunction('github', 'context', 'core', match[1].replace(/^ {12}/gm, '')),
  );
}
const sha = 'a'.repeat(40);
function fixture(files = ['README.md']) {
  const statuses = [];
  const pr = {
    number: 125,
    state: 'open',
    base: { ref: 'main', sha: 'b'.repeat(40), repo: { full_name: 'getlarge/nestjs-tools' } },
    head: { sha },
  };
  const run = {
    id: 100,
    workflow_id: 8,
    run_attempt: 1,
    status: 'completed',
    event: 'workflow_dispatch',
    head_branch: 'main',
    path: '.github/workflows/storage-live-smoke.yml',
    repository: { full_name: 'getlarge/nestjs-tools' },
    display_title: `storage-live-smoke PR #125 @ ${sha}`,
    conclusion: 'success',
    html_url: 'https://github.com/getlarge/nestjs-tools/actions/runs/100',
  };
  const listFiles = () => undefined;
  const listJobs = () => undefined;
  const github = {
    rest: {
      pulls: { get: async () => ({ data: pr }), listFiles },
      repos: {
        createCommitStatus: async (status) => statuses.push(status),
        listCommitStatusesForRef: async () => ({ data: [] }),
      },
      actions: {
        getWorkflowRun: async () => ({ data: run }),
        listJobsForWorkflowRun: listJobs,
        listWorkflowRuns: async () => ({ data: { workflow_runs: [run] } }),
      },
    },
    paginate: async (method) =>
      method === listFiles
        ? files.map((filename) => ({ filename }))
        : ['validate', 'smoke'].map((name) => ({ name, conclusion: 'success' })),
  };
  const context = {
    repo: { owner: 'getlarge', repo: 'nestjs-tools' },
    serverUrl: 'https://github.com',
    payload: { action: 'synchronize', pull_request: structuredClone(pr), workflow_run: run },
  };
  return { github, context, pr, run, statuses };
}

for (const path of ['README.md', 'packages/lock/src/index.ts']) {
  test(`gate passes unrelated ${path}`, async () => {
    const f = fixture([path]);
    await scripts('gate')[0](f.github, f.context);
    assert.equal(f.statuses.at(-1).state, 'success');
    assert.ok(f.statuses.every((status) => status.sha === sha));
  });
}
for (const path of [
  'packages/file-storage/src/index.ts',
  'tools/storage/run-live.cjs',
  '.github/workflows/storage-live-smoke.yml',
]) {
  test(`gate leaves ${path} pending`, async () => {
    const f = fixture([path]);
    await scripts('gate')[0](f.github, f.context);
    assert.equal(f.statuses.at(-1).state, 'pending');
  });
}
test('gate ignores stale PR events', async () => {
  const f = fixture();
  f.pr.head.sha = 'c'.repeat(40);
  await scripts('gate')[0](f.github, f.context);
  assert.deepEqual(f.statuses, []);
});
test('gate fails closed when file discovery fails', async () => {
  const f = fixture();
  f.github.paginate = async () => {
    throw new Error('API unavailable');
  };
  await assert.rejects(scripts('gate')[0](f.github, f.context));
  assert.equal(f.statuses.at(-1).state, 'pending');
});
test('gate compares only the resolved SDK closure for lockfile changes', async () => {
  const f = fixture(['package-lock.json']);
  const packages = Object.fromEntries(
    ['@aws-sdk/client-s3', '@aws-sdk/lib-storage', '@google-cloud/storage', 'unrelated'].map((name) => [
      `node_modules/${name}`,
      { version: '1' },
    ]),
  );
  f.github.rest.repos.getContent = async ({ path, ref }) => {
    const lock = structuredClone(packages);
    if (ref === sha) lock['node_modules/unrelated'].version = '2';
    const data = path === 'package.json' ? { dependencies: {} } : { packages: lock };
    return {
      data: { type: 'file', encoding: 'base64', content: Buffer.from(JSON.stringify(data)).toString('base64') },
    };
  };
  await scripts('gate')[0](f.github, f.context);
  assert.equal(f.statuses.at(-1).state, 'success');
  packages['node_modules/@aws-sdk/client-s3'].dependencies = { unrelated: '*' };
  f.statuses.length = 0;
  await scripts('gate')[0](f.github, f.context);
  assert.equal(f.statuses.at(-1).state, 'pending');
});
test('renamed storage files and truncated diffs require smoke', async () => {
  const f = fixture();
  f.github.paginate = async () => [
    { filename: 'elsewhere.ts', previous_filename: 'packages/file-storage/src/index.ts' },
  ];
  await scripts('gate')[0](f.github, f.context);
  assert.equal(f.statuses.at(-1).state, 'pending');
  f.github.paginate = async () => Array.from({ length: 3000 }, () => ({ filename: 'README.md' }));
  await scripts('gate')[0](f.github, f.context);
  assert.equal(f.statuses.at(-1).state, 'pending');
});
test('reporter records success only on tested PR SHA', async () => {
  const f = fixture();
  await scripts('report')[0](f.github, f.context);
  assert.equal(f.statuses.at(-1).sha, sha);
  assert.equal(f.statuses.at(-1).state, 'success');
});
for (const conclusion of ['failure', 'cancelled', 'timed_out', 'skipped']) {
  test(`reporter records ${conclusion} as failure`, async () => {
    const f = fixture();
    f.run.conclusion = conclusion;
    await scripts('report')[0](f.github, f.context);
    assert.equal(f.statuses.at(-1).state, 'failure');
  });
}
for (const mutation of [
  (f) => {
    f.pr.head.sha = 'c'.repeat(40);
  },
  (f) => {
    f.pr.state = 'closed';
  },
  (f) => {
    f.run.event = 'pull_request';
  },
  (f) => {
    f.run.head_branch = 'evil';
  },
  (f) => {
    f.run.path = 'wrong.yml';
  },
]) {
  test('reporter rejects stale or untrusted run metadata', async () => {
    const f = fixture();
    mutation(f);
    await scripts('report')[0](f.github, f.context);
    assert.deepEqual(f.statuses, []);
  });
}
test('reporter rejects skipped protected job and older dispatches', async () => {
  const f = fixture();
  f.github.paginate = async () => [
    { name: 'validate', conclusion: 'success' },
    { name: 'smoke', conclusion: 'skipped' },
  ];
  await scripts('report')[0](f.github, f.context);
  assert.equal(f.statuses.at(-1).state, 'failure');
  f.statuses.length = 0;
  f.github.rest.actions.listWorkflowRuns = async () => ({ data: { workflow_runs: [{ ...f.run, id: 101 }] } });
  await scripts('report')[0](f.github, f.context);
  assert.deepEqual(f.statuses, []);
});
test('local configuration discards ambient cloud settings and credentials', () => {
  const clean = localEnv({
    AWS_PROFILE: 'real',
    AWS_SECRET_ACCESS_KEY: 'secret',
    S3_ENDPOINT: 'https://aws.example',
    STORAGE_EMULATOR_HOST: 'https://google.example',
    GOOGLE_APPLICATION_CREDENTIALS: '/real/key.json',
    PREFIX: 'real',
    PATH: '/bin',
  });
  assert.deepEqual(clean, { PATH: '/bin', ...emulatorEnv });
});

test('reporter ignores results from an earlier rerun attempt', async () => {
  const f = fixture();
  f.github.rest.actions.getWorkflowRun = async () => ({ data: { ...f.run, run_attempt: 2 } });
  await scripts('report')[0](f.github, f.context);
  assert.deepEqual(f.statuses, []);
});
test('gate never resurrects an older success after a newer live failure', async () => {
  const f = fixture(['packages/file-storage/src/index.ts']);
  f.github.rest.repos.listCommitStatusesForRef = async () => ({
    data: [
      { context: 'storage-live-smoke', state: 'failure', target_url: `${f.run.html_url}1` },
      { context: 'storage-live-smoke', state: 'success', target_url: f.run.html_url },
    ],
  });
  await scripts('gate')[0](f.github, f.context);
  assert.equal(f.statuses.at(-1).state, 'pending');
});
test('manual validation requires current SHA and independent environment approval', async () => {
  const f = fixture();
  const environment = {
    can_admins_bypass: false,
    protection_rules: [
      { type: 'required_reviewers', prevent_self_review: true, reviewers: [{ type: 'User', reviewer: { id: 1 } }] },
    ],
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
  };
  f.github.rest.repos.getEnvironment = async () => ({ data: environment });
  f.github.rest.repos.listDeploymentBranchPolicies = async () => ({
    data: { total_count: 1, branch_policies: [{ name: 'main', type: 'branch' }] },
  });
  const previous = { PR_NUMBER: process.env.PR_NUMBER, HEAD_SHA: process.env.HEAD_SHA };
  process.env.PR_NUMBER = '125';
  process.env.HEAD_SHA = sha;
  const outputs = {};
  try {
    await scripts('smoke')[0](f.github, f.context, {
      setOutput: (key, value) => {
        outputs[key] = value;
      },
    });
    assert.deepEqual(outputs, { sha, number: 125 });
    environment.can_admins_bypass = true;
    await assert.rejects(scripts('smoke')[0](f.github, f.context, {}), /independent review/);
    f.pr.head.sha = 'c'.repeat(40);
    await assert.rejects(scripts('smoke')[0](f.github, f.context, {}), /requested SHA/);
    await assert.rejects(scripts('smoke')[1](f.github, f.context, {}), /changed while awaiting approval/);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
test('untrusted PR and reporter workflows never check out or execute PR code', () => {
  for (const workflow of ['gate', 'report']) {
    const yaml = readFileSync(resolve(__dirname, `../../.github/workflows/storage-live-${workflow}.yml`), 'utf8');
    assert.doesNotMatch(yaml, /uses: actions\/checkout|\n\s+run:|download-artifact/);
  }
  const ci = readFileSync(resolve(__dirname, '../../.github/workflows/node.yml'), 'utf8');
  assert.match(ci, /node-version: \[22.x, 24.x\]/);
  assert.match(ci, /persist-credentials: false/);
  assert.match(ci, /pull-requests: read/);
  assert.doesNotMatch(
    ci,
    /secrets\.|id-token:|pull_request_target|github.head_ref|configure-aws|google-github-actions\/auth/,
  );
});

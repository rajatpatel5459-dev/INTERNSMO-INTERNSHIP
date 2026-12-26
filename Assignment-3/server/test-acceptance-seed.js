const assert = require('node:assert/strict');
const { assertSafeDatabase } = require('./seed/seedAcceptanceData');

const savedEnvironment = {
  ACCEPTANCE_MONGO_URI: process.env.ACCEPTANCE_MONGO_URI,
  ALLOW_ACCEPTANCE_SEED: process.env.ALLOW_ACCEPTANCE_SEED,
  ACCEPTANCE_SEED_CONFIRM: process.env.ACCEPTANCE_SEED_CONFIRM
};

function setSafeOptIn(uri = 'mongodb://127.0.0.1:27017/watchspace_acceptance') {
  process.env.ACCEPTANCE_MONGO_URI = uri;
  process.env.ALLOW_ACCEPTANCE_SEED = 'true';
  process.env.ACCEPTANCE_SEED_CONFIRM = 'watchspace_acceptance';
}

try {
  delete process.env.ACCEPTANCE_MONGO_URI;
  delete process.env.ALLOW_ACCEPTANCE_SEED;
  delete process.env.ACCEPTANCE_SEED_CONFIRM;
  assert.throws(() => assertSafeDatabase(undefined), /MONGO_URI is never used/);

  setSafeOptIn('mongodb://127.0.0.1:27017/other_database');
  assert.throws(() => assertSafeDatabase(process.env.ACCEPTANCE_MONGO_URI), /restricted to the watchspace_acceptance database/);

  setSafeOptIn('mongodb://db.example.com:27017/watchspace_acceptance');
  assert.throws(() => assertSafeDatabase(process.env.ACCEPTANCE_MONGO_URI), /restricted to a loopback MongoDB server/);

  setSafeOptIn();
  assert.doesNotThrow(() => assertSafeDatabase(process.env.ACCEPTANCE_MONGO_URI));
  console.log('Acceptance seed safety checks passed.');
} finally {
  for (const [key, value] of Object.entries(savedEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

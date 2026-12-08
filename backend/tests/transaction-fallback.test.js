const test = require('node:test');
const assert = require('node:assert/strict');
const withTransactionFallback = require('../utils/transactionFallback');

test('runs the operation again without a session when MongoDB does not support transactions', async () => {
  const session = {
    withTransaction: async operation => {
      await operation(session);
      throw new Error('Transaction numbers are only allowed on a replica set member or mongos');
    }
  };
  const receivedSessions = [];

  const result = await withTransactionFallback(session, dbSession => {
    receivedSessions.push(dbSession);
    return 'reset complete';
  });

  assert.deepEqual(receivedSessions, [session, null]);
  assert.equal(result, 'reset complete');
});

test('does not retry the operation for unrelated transaction failures', async () => {
  const failure = new Error('Database connection lost');
  const session = { withTransaction: async () => { throw failure; } };
  let attempts = 0;

  await assert.rejects(
    withTransactionFallback(session, async () => { attempts += 1; }),
    failure
  );
  assert.equal(attempts, 0);
});

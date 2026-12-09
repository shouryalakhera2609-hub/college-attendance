const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { authenticate } = require('../middleware/authenticate');

test('authentication reports database failures as server errors, not expired sessions', async () => {
  const secret = 'test-secret-with-at-least-32-characters';
  const previousSecret = process.env.JWT_SECRET;
  const originalFindById = User.findById;
  const databaseError = new Error('Database unavailable');
  process.env.JWT_SECRET = secret;
  User.findById = async () => { throw databaseError; };

  try {
    const token = jwt.sign({ sub: 'user-id', tv: 0 }, secret, { expiresIn: '1h', algorithm: 'HS256' });
    let forwardedError;
    const response = {
      status() { assert.fail('Database errors should not be returned as authentication failures'); },
      json() { assert.fail('Database errors should not be returned as authentication failures'); }
    };

    await authenticate(
      { cookies: { ca_token: token } },
      response,
      error => { forwardedError = error; }
    );

    assert.equal(forwardedError, databaseError);
  } finally {
    User.findById = originalFindById;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('authentication still rejects invalid tokens as expired sessions', async () => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';
  let responseStatus;
  let responseBody;

  try {
    await authenticate(
      { cookies: { ca_token: 'invalid-token' } },
      {
        status(status) {
          responseStatus = status;
          return this;
        },
        json(body) {
          responseBody = body;
        }
      },
      () => assert.fail('Invalid tokens should not continue')
    );

    assert.equal(responseStatus, 401);
    assert.deepEqual(responseBody, { success: false, message: 'Session expired' });
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const bcrypt = require('bcrypt');
const HodId = require('../models/HodId');
const authRoutes = require('../routes/auth.routes');
const errorHandler = require('../middleware/errorHandler');

test('HOD quick login accepts text PINs and locks repeated failures', async () => {
  const originalFindOne = HodId.findOne;
  const originalFindByIdAndUpdate = HodId.findByIdAndUpdate;
  const originalUpdateOne = HodId.updateOne;
  const pinRecord = {
    _id: 'hod-id',
    pinHash: bcrypt.hashSync('NightOwl42', 4),
    pinFailedAttempts: 0,
    pinLockedUntil: undefined
  };
  HodId.findOne = () => ({
    select: async () => pinRecord
  });
  HodId.findByIdAndUpdate = (_id, update) => ({
    select: async () => {
      pinRecord.pinFailedAttempts += update.$inc.pinFailedAttempts;
      return pinRecord;
    }
  });
  HodId.updateOne = async (_query, update) => {
    if (update.$set?.pinLockedUntil) pinRecord.pinLockedUntil = update.$set.pinLockedUntil;
  };

  const app = express();
  app.use(express.json());
  app.use('/api/v1/auth', authRoutes);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${server.address().port}/api/v1/auth/hod/quick-login`;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'hod@example.com', pin: 'WrongName7' })
      });
      assert.equal(response.status, 401);
    }
    assert.equal(pinRecord.pinFailedAttempts, 5);
    assert.ok(pinRecord.pinLockedUntil > new Date());
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    HodId.findOne = originalFindOne;
    HodId.findByIdAndUpdate = originalFindByIdAndUpdate;
    HodId.updateOne = originalUpdateOne;
  }
});

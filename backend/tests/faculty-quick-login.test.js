const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const bcrypt = require('bcrypt');
const HodFacultyId = require('../models/HodFacultyId');
const authRoutes = require('../routes/auth.routes');
const errorHandler = require('../middleware/errorHandler');

test('faculty quick login accepts text PINs and locks repeated failures', async () => {
  const originalFindOne = HodFacultyId.findOne;
  const originalFindByIdAndUpdate = HodFacultyId.findByIdAndUpdate;
  const originalUpdateOne = HodFacultyId.updateOne;
  const pinRecord = {
    _id: 'faculty-id',
    pinHash: bcrypt.hashSync('FacultyPass42', 4),
    pinFailedAttempts: 0,
    pinLockedUntil: undefined
  };
  HodFacultyId.findOne = () => ({
    sort() { return this; },
    select: async () => pinRecord
  });
  HodFacultyId.findByIdAndUpdate = (_id, update) => ({
    select: async () => {
      pinRecord.pinFailedAttempts += update.$inc.pinFailedAttempts;
      return pinRecord;
    }
  });
  HodFacultyId.updateOne = async (_query, update) => {
    if (update.$set?.pinLockedUntil) pinRecord.pinLockedUntil = update.$set.pinLockedUntil;
  };

  const app = express();
  app.use(express.json());
  app.use('/api/v1/auth', authRoutes);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${server.address().port}/api/v1/auth/faculty/quick-login`;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'faculty@example.com', pin: 'WrongFaculty42' })
      });
      assert.equal(response.status, 401);
    }
    assert.equal(pinRecord.pinFailedAttempts, 5);
    assert.ok(pinRecord.pinLockedUntil > new Date());
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    HodFacultyId.findOne = originalFindOne;
    HodFacultyId.findByIdAndUpdate = originalFindByIdAndUpdate;
    HodFacultyId.updateOne = originalUpdateOne;
  }
});

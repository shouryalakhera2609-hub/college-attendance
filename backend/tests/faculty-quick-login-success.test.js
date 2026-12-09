const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const bcrypt = require('bcrypt');
const HodFacultyId = require('../models/HodFacultyId');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const authRoutes = require('../routes/auth.routes');
const errorHandler = require('../middleware/errorHandler');

test('faculty can quick-login with the PIN saved by their HOD', async () => {
  const previousSecret = process.env.JWT_SECRET;
  const originalFindOne = HodFacultyId.findOne;
  const originalUpdateOne = HodFacultyId.updateOne;
  const originalUserFindOne = User.findOne;
  const originalAuditCreate = AuditLog.create;
  const facultyId = {
    _id: 'faculty-id',
    name: 'Faculty Member',
    email: 'faculty@example.com',
    campus: 'BIRT',
    department: 'department-id',
    mobile: '1234567890',
    pinHash: bcrypt.hashSync('FacultyPass42', 4),
    pinFailedAttempts: 0
  };
  const user = {
    _id: 'user-id',
    id: 'user-id',
    email: facultyId.email,
    role: 'faculty',
    active: true,
    toSafe: () => ({ id: 'user-id', role: 'faculty' })
  };
  process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';
  HodFacultyId.findOne = () => ({
    sort() { return this; },
    select: async () => facultyId
  });
  HodFacultyId.updateOne = async () => ({ acknowledged: true });
  User.findOne = async () => user;
  AuditLog.create = async () => ({});

  const app = express();
  app.use(express.json());
  app.use('/api/v1/auth', authRoutes);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise(resolve => server.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/auth/faculty/quick-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: facultyId.email, pin: 'FacultyPass42' })
    });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, { id: 'user-id', role: 'faculty' });
    assert.match(response.headers.get('set-cookie') || '', /ca_token=/);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    HodFacultyId.findOne = originalFindOne;
    HodFacultyId.updateOne = originalUpdateOne;
    User.findOne = originalUserFindOne;
    AuditLog.create = originalAuditCreate;
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

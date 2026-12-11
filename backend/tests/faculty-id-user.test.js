const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const {
  findFacultyIdUser,
  synchronizeFacultyIdUser
} = require('../utils/facultyIdUser');

describe('faculty ID user identity', () => {
  test('updates reconnect to the account recorded under an earlier email', async () => {
    const originalAuditFind = AuditLog.find;
    const originalUserFindOne = User.findOne;
    const account = { _id: 'existing-faculty-account' };
    const facultyId = {
      _id: 'faculty-id',
      email: 'new-faculty@example.com',
      campus: 'BIRT',
      department: 'department-id'
    };
    let userFilter;

    AuditLog.find = filter => {
      assert.deepEqual(filter, {
        entity: 'HodFacultyId',
        entityId: facultyId._id,
        action: { $in: ['hod.faculty-id.create', 'hod.faculty-id.update'] }
      });
      return {
        select() { return this; },
        sort() { return this; },
        lean: async () => [
          { after: { email: 'old-faculty@example.com' } },
          { before: { email: 'old-faculty@example.com' }, after: { email: facultyId.email } }
        ]
      };
    };
    User.findOne = filter => {
      userFilter = filter;
      return {
        sort() { return this; },
        then(resolve, reject) { return Promise.resolve(account).then(resolve, reject); }
      };
    };

    try {
      const linked = await findFacultyIdUser(facultyId, {
        campus: facultyId.campus,
        department: facultyId.department
      });

      assert.equal(linked, account);
      assert.deepEqual(userFilter, {
        role: 'faculty',
        campus: 'BIRT',
        department: 'department-id',
        email: { $in: ['new-faculty@example.com', 'old-faculty@example.com'] }
      });
    } finally {
      AuditLog.find = originalAuditFind;
      User.findOne = originalUserFindOne;
    }
  });

  test('login keeps the existing data account when its updated email has a duplicate account', async () => {
    const originalUserFindOne = User.findOne;
    const originalUserExists = User.exists;
    const facultyId = {
      email: 'new-faculty@example.com',
      name: 'Updated Faculty Member',
      mobile: '1234567890',
      campus: 'BIRT',
      department: 'department-id'
    };
    const existingAccount = {
      _id: 'original-account',
      email: 'old-faculty@example.com',
      name: 'Original Faculty Member',
      phone: '0987654321',
      role: 'faculty',
      campus: facultyId.campus,
      department: facultyId.department,
      tokenVersion: 0,
      save: async () => {}
    };
    const duplicateAccount = {
      _id: 'duplicate-account',
      role: 'faculty',
      campus: facultyId.campus,
      department: facultyId.department
    };
    User.findOne = async filter => {
      if (filter.email === facultyId.email && filter._id?.$ne === existingAccount._id) return duplicateAccount;
      return null;
    };
    User.exists = async () => false;

    try {
      await synchronizeFacultyIdUser(existingAccount, facultyId);

      assert.equal(existingAccount._id, 'original-account');
      assert.equal(existingAccount.email, 'old-faculty@example.com');
      assert.equal(existingAccount.name, facultyId.name);
      assert.equal(existingAccount.phone, facultyId.mobile);
      assert.equal(existingAccount.tokenVersion, 1);
    } finally {
      User.findOne = originalUserFindOne;
      User.exists = originalUserExists;
    }
  });
});

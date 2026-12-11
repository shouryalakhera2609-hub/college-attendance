const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const { fail } = require('./helpers');

async function findFacultyIdUser(facultyId, { campus, department }) {
  if (facultyId.facultyUser) {
    const linkedUser = await User.findOne({
      _id: facultyId.facultyUser,
      role: 'faculty',
      campus,
      department
    });
    if (linkedUser) return linkedUser;
  }

  const history = await AuditLog.find({
    entity: 'HodFacultyId',
    entityId: facultyId._id,
    action: { $in: ['hod.faculty-id.create', 'hod.faculty-id.update'] }
  }).select('before after').sort({ createdAt: 1, _id: 1 }).lean();
  const emails = [...new Set([
    facultyId.email,
    ...history.flatMap(entry => [entry.before?.email, entry.after?.email])
  ].filter(Boolean))];
  if (!emails.length) return null;

  return User.findOne({
    role: 'faculty',
    campus,
    department,
    email: { $in: emails }
  }).sort({ createdAt: 1, _id: 1 });
}

async function assertFacultyEmailAvailable(email, linkedUserId, { campus, department } = {}) {
  const emailOwner = await User.findOne({
    email,
    ...(linkedUserId ? { _id: { $ne: linkedUserId } } : {}),
  });
  if (emailOwner && (!linkedUserId
      || emailOwner.role !== 'faculty'
      || emailOwner.campus !== campus
      || String(emailOwner.department) !== String(department))) {
    throw fail(409, 'This email is already assigned to another account. Contact your college administrator.');
  }
  const idOwner = await User.exists({
    ...(linkedUserId ? { _id: { $ne: linkedUserId } } : {}),
    instId: email
  });
  if (idOwner) throw fail(409, 'This email is already assigned to another account. Contact your college administrator.');
  return Boolean(emailOwner);
}

async function synchronizeFacultyIdUser(user, { email, name, mobile, campus, department }, { forceTokenVersion = false } = {}) {
  const emailOccupied = await assertFacultyEmailAvailable(email, user._id, { campus, department });
  const oldEmail = user.email;
  const nextEmail = emailOccupied ? oldEmail : email;
  const changed = user.email !== nextEmail
    || user.name !== name
    || user.phone !== mobile
    || user.campus !== campus
    || String(user.department) !== String(department);
  if (!changed && !forceTokenVersion) return false;

  user.email = nextEmail;
  user.name = name;
  user.phone = mobile;
  user.campus = campus;
  user.department = department;
  if (!emailOccupied && user.instId === oldEmail) user.instId = email;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();
  return true;
}

module.exports = {
  findFacultyIdUser,
  assertFacultyEmailAvailable,
  synchronizeFacultyIdUser
};

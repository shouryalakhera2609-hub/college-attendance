const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
if (!process.env.MONGO_URI && process.env.MONGODB_URI) {
  process.env.MONGO_URI = process.env.MONGODB_URI;
}

const mongoose = require('mongoose');
const connect = require('../config/db');
const User = require('../models/User');
const Enrollment = require('../models/Enrollment');
const FacultyAssignment = require('../models/FacultyAssignment');
const AttendanceSession = require('../models/AttendanceSession');
const AttendanceRecord = require('../models/AttendanceRecord');
const CorrectionRequest = require('../models/CorrectionRequest');
const FacultySubjectHistory = require('../models/FacultySubjectHistory');
const AuditLog = require('../models/AuditLog');
const PasswordResetOtp = require('../models/PasswordResetOtp');
const RegistrationOtp = require('../models/RegistrationOtp');

async function main() {
  if (!process.argv.includes('--confirm')) {
    console.error('Refusing to delete: rerun with --confirm');
    process.exit(1);
  }

  await connect();
  const users = await User.find({ role: { $in: ['hod', 'faculty', 'student'] } })
    .select('_id email role')
    .lean();
  const ids = users.map(user => user._id);
  const emails = users.map(user => user.email).filter(Boolean);

  if (!ids.length) {
    console.log('No hod, faculty, or student accounts found.');
    await mongoose.disconnect();
    return;
  }

  const studentIds = users.filter(user => user.role === 'student').map(user => user._id);
  const facultyIds = users.filter(user => user.role === 'faculty').map(user => user._id);
  const hodAndFacultyIds = users.filter(user => user.role === 'hod' || user.role === 'faculty').map(user => user._id);

  const sessionIds = await AttendanceSession.find({ faculty: { $in: hodAndFacultyIds } }).distinct('_id');
  const recordIds = await AttendanceRecord.find({
    $or: [
      { student: { $in: studentIds } },
      { faculty: { $in: hodAndFacultyIds } },
      { session: { $in: sessionIds } }
    ]
  }).distinct('_id');

  const session = await mongoose.startSession();
  let result;
  result = await session.withTransaction(async () => {
    const correctionRequests = await CorrectionRequest.deleteMany({
      $or: [
        { student: { $in: studentIds } },
        { faculty: { $in: hodAndFacultyIds } },
        { reviewedBy: { $in: ids } },
        { session: { $in: sessionIds } },
        { record: { $in: recordIds } }
      ]
    }, { session });
    const attendanceRecords = await AttendanceRecord.deleteMany({
      $or: [
        { student: { $in: studentIds } },
        { faculty: { $in: hodAndFacultyIds } },
        { session: { $in: sessionIds } }
      ]
    }, { session });
    const attendanceSessions = await AttendanceSession.deleteMany({
      faculty: { $in: hodAndFacultyIds }
    }, { session });
    const enrollments = await Enrollment.deleteMany({ student: { $in: studentIds } }, { session });
    const assignments = await FacultyAssignment.deleteMany({ faculty: { $in: hodAndFacultyIds } }, { session });
    const histories = await FacultySubjectHistory.deleteMany({ faculty: { $in: hodAndFacultyIds } }, { session });
    await FacultySubjectHistory.updateMany(
      { 'students.id': { $in: studentIds.map(id => String(id)) } },
      { $pull: { students: { id: { $in: studentIds.map(id => String(id)) } } } },
      { session }
    );
    const auditLogs = await AuditLog.deleteMany({ actor: { $in: ids } }, { session });
    const passwordResetOtps = await PasswordResetOtp.deleteMany({ email: { $in: emails } }, { session });
    const registrationOtps = await RegistrationOtp.deleteMany({ email: { $in: emails } }, { session });
    const usersDeleted = await User.deleteMany({ _id: { $in: ids } }, { session });

    return {
      users: usersDeleted.deletedCount,
      enrollments: enrollments.deletedCount,
      assignments: assignments.deletedCount,
      attendanceSessions: attendanceSessions.deletedCount,
      attendanceRecords: attendanceRecords.deletedCount,
      correctionRequests: correctionRequests.deletedCount,
      histories: histories.deletedCount,
      auditLogs: auditLogs.deletedCount,
      passwordResetOtps: passwordResetOtps.deletedCount,
      registrationOtps: registrationOtps.deletedCount
    };
  });

  console.log(JSON.stringify({
    preservedRoles: ['admin'],
    deletedByRole: users.reduce((counts, user) => {
      counts[user.role] = (counts[user.role] || 0) + 1;
      return counts;
    }, {}),
    relatedRecordsDeleted: result
  }, null, 2));
  await mongoose.disconnect();
}

main().catch(async error => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

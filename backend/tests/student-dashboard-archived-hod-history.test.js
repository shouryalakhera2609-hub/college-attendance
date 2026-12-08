const test = require('node:test');
const assert = require('node:assert/strict');
const User = require('../models/User');
const Department = require('../models/Department');
const AuditLog = require('../models/AuditLog');
const FacultySubjectHistory = require('../models/FacultySubjectHistory');
const HodFileUpload = require('../models/HodFileUpload');
const Semester = require('../models/Semester');
const StudentForm = require('../models/StudentForm');
const attendanceService = require('../services/attendance.service');
const uploadedSubjects = require('../utils/uploadedSubjects');
const hodFileCampus = require('../utils/hodFileCampus');

const query = value => ({
  select() { return this; },
  populate() { return this; },
  sort() { return this; },
  limit() { return this; },
  lean: async () => value
});

test('student dashboard loads subject history owned by a deleted HOD', async t => {
  const originals = {
    userDistinct: User.distinct,
    userFind: User.find,
    departmentFindById: Department.findById,
    auditDistinct: AuditLog.distinct,
    historyFind: FacultySubjectHistory.find,
    fileFind: HodFileUpload.find,
    semesterFindById: Semester.findById,
    formAggregate: StudentForm.aggregate,
    attendanceSummary: attendanceService.summary,
    uploadedSubjectsForStudent: uploadedSubjects.uploadedSubjectsForStudent,
    uploadedBatchSubjectsFromFiles: uploadedSubjects.uploadedBatchSubjectsFromFiles,
    backfillCampuses: hodFileCampus.backfillHodFileCampuses
  };
  t.after(() => {
    Object.assign(User, { distinct: originals.userDistinct, find: originals.userFind });
    Department.findById = originals.departmentFindById;
    AuditLog.distinct = originals.auditDistinct;
    FacultySubjectHistory.find = originals.historyFind;
    HodFileUpload.find = originals.fileFind;
    Semester.findById = originals.semesterFindById;
    StudentForm.aggregate = originals.formAggregate;
    attendanceService.summary = originals.attendanceSummary;
    uploadedSubjects.uploadedSubjectsForStudent = originals.uploadedSubjectsForStudent;
    uploadedSubjects.uploadedBatchSubjectsFromFiles = originals.uploadedBatchSubjectsFromFiles;
    hodFileCampus.backfillHodFileCampuses = originals.backfillCampuses;
  });

  User.distinct = async () => ['current-faculty'];
  User.find = () => ({ distinct: async () => ['current-hod'] });
  Department.findById = () => query({ name: 'Computer Science' });
  AuditLog.distinct = async (_field, filter) => (
    filter.action === 'hod.login' ? ['deleted-hod'] : []
  );
  FacultySubjectHistory.find = filter => {
    assert.ok(filter.faculty.$in.includes('deleted-hod'));
    assert.deepEqual(filter.code.$in, ['APTITUDE']);
    return query([{
      code: 'APTITUDE',
      students: [{ id: 'old-student-id', rollNo: 'R001', status: 'present' }]
    }]);
  };
  HodFileUpload.find = () => query([]);
  Semester.findById = () => query({ number: 1 });
  StudentForm.aggregate = async () => [];
  attendanceService.summary = async () => ({ present: 0, absent: 0, total: 0 });
  uploadedSubjects.uploadedSubjectsForStudent = () => [{ code: 'APTITUDE' }];
  uploadedSubjects.uploadedBatchSubjectsFromFiles = () => [];
  hodFileCampus.backfillHodFileCampuses = async () => {};

  const { getStudentAttendanceData } = require('../services/studentDashboardAttendance.service');
  const result = await getStudentAttendanceData({
    _id: 'student-1',
    campus: 'BIRT',
    department: 'department-1',
    semester: 'semester-1',
    branch: 'CSE'
  });

  assert.equal(result.histories.length, 1);
});

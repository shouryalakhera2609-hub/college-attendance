const test = require('node:test');
const assert = require('node:assert/strict');
const AttendanceRecord = require('../models/AttendanceRecord');
const FacultySubjectHistory = require('../models/FacultySubjectHistory');
const HodFileUpload = require('../models/HodFileUpload');
const StudentForm = require('../models/StudentForm');
const User = require('../models/User');
const hodFileCampus = require('../utils/hodFileCampus');
const { getAverageAttendanceByStudent } = require('../services/studentAttendance.service');

const query = value => ({
  select() { return this; },
  populate() { return this; },
  sort() { return this; },
  limit() { return this; },
  lean: async () => value
});

test('HOD student average includes batch history and approved other attendance', async () => {
  const originals = {
    findFiles: HodFileUpload.find,
    distinctUsers: User.distinct,
    aggregateRecords: AttendanceRecord.aggregate,
    aggregateForms: StudentForm.aggregate,
    findHistories: FacultySubjectHistory.find,
    backfillCampuses: hodFileCampus.backfillHodFileCampuses
  };
  const files = [
    {
      kind: 'student-list',
      fileName: 'T1-students.csv',
      content: Buffer.from('Name,Enrollment Number\r\nTest Student,R001', 'utf8')
    },
    {
      kind: 'training-csv',
      fileName: 'training.csv',
      department: { name: 'Computer Science' },
      content: Buffer.from('Section,Subject 1\r\nSection T1,Communication (T1)', 'utf8')
    }
  ];
  try {
    hodFileCampus.backfillHodFileCampuses = async () => {};
    HodFileUpload.find = () => query(files);
    User.distinct = async () => ['faculty-1'];
    AttendanceRecord.aggregate = async () => [{ _id: 'student-1', present: 1, absent: 1 }];
    StudentForm.aggregate = async () => [{ _id: 'student-1', lectures: 1 }];
    FacultySubjectHistory.find = filter => {
      assert.deepEqual(filter.code.$in, ['Communication']);
      return query([{
        code: 'Communication',
        students: [{ id: 'student-1' }]
      }]);
    };

    const averages = await getAverageAttendanceByStudent([{
      _id: 'student-1',
      name: 'Test Student',
      rollNo: 'R001',
      studentBatches: []
    }], 'BIRT');

    assert.equal(averages.get('student-1'), 100);
  } finally {
    HodFileUpload.find = originals.findFiles;
    User.distinct = originals.distinctUsers;
    AttendanceRecord.aggregate = originals.aggregateRecords;
    StudentForm.aggregate = originals.aggregateForms;
    FacultySubjectHistory.find = originals.findHistories;
    hodFileCampus.backfillHodFileCampuses = originals.backfillCampuses;
  }
});

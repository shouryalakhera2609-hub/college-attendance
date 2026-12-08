const test = require('node:test');
const assert = require('node:assert/strict');
const {
  assignedFacultyIdsForDepartment,
  departmentOverall
} = require('../utils/hodDepartmentAttendance');
const User = require('../models/User');
const Section = require('../models/Section');
const FacultyAssignment = require('../models/FacultyAssignment');
const AuditLog = require('../models/AuditLog');

test('department attendance includes faculty history owners from deleted HOD accounts', async t => {
  const originalSectionFind = Section.find;
  const originalAssignmentFind = FacultyAssignment.find;
  const originalUserFind = User.find;
  const originalAuditDistinct = AuditLog.distinct;

  t.after(() => {
    Section.find = originalSectionFind;
    FacultyAssignment.find = originalAssignmentFind;
    User.find = originalUserFind;
    AuditLog.distinct = originalAuditDistinct;
  });

  Section.find = () => ({ distinct: async () => ['section-1'] });
  FacultyAssignment.find = () => ({ distinct: async () => ['faculty-1'] });
  User.find = filter => ({
    distinct: async () => filter.role === 'hod' ? ['current-hod'] : []
  });
  AuditLog.distinct = async (field, filter) => {
    assert.equal(field, 'entityId');
    assert.equal(filter['after.campus'] || filter['before.campus'], 'BIRT');
    assert.equal(
      filter['after.departmentName'] || String(filter['before.department']),
      filter['after.departmentName'] ? 'Computer Science' : 'department-1'
    );
    return filter.action === 'hod.login' ? ['previous-hod'] : ['deleted-hod'];
  };

  const ids = await assignedFacultyIdsForDepartment({
    _id: 'current-hod',
    role: 'hod',
    department: 'department-1',
    departmentName: 'Computer Science'
  }, 'BIRT');

  assert.deepEqual(ids.sort(), [
    'current-hod',
    'deleted-hod',
    'faculty-1',
    'previous-hod'
  ]);
});

test('department attendance counts only students in the active roster', () => {
  const roster = [
    { _id: 'student-1', rollNo: 'ROLL-1' },
    { _id: 'student-2', rollNo: 'ROLL-2' }
  ];
  const histories = [
    { students: [{ id: 'student-1' }, { id: 'inactive-student' }], totalStudents: 2 },
    { students: [{ id: 'old-id', rollNo: 'roll-2' }], totalStudents: 2 },
    { students: [{ id: 'student-1' }], totalStudents: 2 }
  ];

  assert.deepEqual(departmentOverall(roster, histories), {
    present: 1,
    total: 2,
    percentage: 50
  });
});

test('department attendance is empty when there are no matching histories', () => {
  assert.deepEqual(departmentOverall([], []), {
    present: 0,
    total: 0,
    percentage: null
  });
});

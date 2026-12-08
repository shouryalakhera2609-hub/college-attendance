const test = require('node:test');
const assert = require('node:assert/strict');
const { uploadedBatchDataFromFiles } = require('../utils/uploadedSubjects');
const {
  studentIdsByBatch,
  hodBatchAttendance,
  batchAttendanceMasterSheet,
  batchSubjectsForMasterSheet,
  batchSubjectAttendanceMasterSheet
} = require('../utils/hodBatchAttendance');

const file = (kind, fileName, text) => ({
  kind,
  fileName,
  content: Buffer.from(text, 'utf8')
});

test('finds uploaded batches even when a batch has no subject cells', () => {
  const data = uploadedBatchDataFromFiles({
    files: [
      file('department-csv', 'department.csv', [
        'Section,Subject 1',
        'Section D1,CS501 (TOC)',
        'Section D2,',
        'Section D3,CS501 (TOC)'
      ].join('\r\n')),
      file('training-csv', 'training.csv', [
        'Section,Subject 1',
        'Section T1,Communication (T1)'
      ].join('\r\n'))
    ]
  });

  assert.deepEqual(data.batches, ['D1', 'D2', 'D3', 'T1']);
  assert.deepEqual(data.subjects.map(subject => subject.batch), ['D1', 'D3', 'T1']);
});

test('calculates batch and subject attendance only for roster members', () => {
  const batchData = {
    batches: ['D1', 'T1'],
    subjects: [
      { batch: 'D1', code: 'CS501', name: 'TOC' },
      { batch: 'T1', code: 'CS501', name: 'TOC', trainingLecture: true }
    ]
  };
  const students = [
    { _id: 'd1-a', name: 'Alice', rollNo: 'E1', studentBatches: ['D1'] },
    { _id: 'd1-b', name: 'Bob', rollNo: 'E2', studentBatches: ['D1'] },
    { _id: 't1-a', name: 'Carol', rollNo: 'E3', studentBatches: ['T1'] }
  ];
  const studentsByBatch = studentIdsByBatch({ batches: batchData.batches, students, rosterFiles: [] });
  const result = hodBatchAttendance({
    batchData,
    studentsByBatch,
    histories: [{
      code: 'cs501',
      date: '2026-12-01',
      students: [{ id: 'd1-a' }, { id: 't1-a' }]
    }]
  });

  assert.deepEqual(result.batches.map(batch => [batch.name, batch.students, batch.percentage]), [
    ['D1', 2, 50],
    ['T1', 1, 100]
  ]);
  assert.deepEqual(result.subjects.map(subject => subject.averagePresent.percentage), [50, 100]);
});

test('matches old attendance history to a recreated student by enrollment number', () => {
  const result = hodBatchAttendance({
    batchData: {
      batches: ['D1'],
      subjects: [{ batch: 'D1', code: 'APT', name: 'Aptitude' }]
    },
    studentsByBatch: new Map([['D1', new Set(['current-student'])]]),
    students: [{ _id: 'current-student', rollNo: '0173-CD-241056' }],
    histories: [{
      code: 'APT',
      date: '2026-12-01',
      students: [{ id: 'previous-student-id', rollNo: '0173CD241056' }]
    }]
  });

  assert.deepEqual(result.subjects[0].averagePresent, {
    present: 1,
    total: 1,
    percentage: 100
  });
  assert.equal(result.batches[0].percentage, 100);
});

test('uses every history when calculating a selected date-range attendance summary', () => {
  const input = {
    batchData: {
      batches: ['D1'],
      subjects: [{ batch: 'D1', code: 'CS501', name: 'TOC' }]
    },
    studentsByBatch: new Map([['D1', new Set(['student-a'])]]),
    histories: [
      { code: 'CS501', date: '2026-12-01', students: [{ id: 'student-a' }] },
      { code: 'CS501', date: '2026-12-02', students: [] },
      { code: 'CS501', date: '2026-12-03', students: [] },
      { code: 'CS501', date: '2026-12-04', students: [] }
    ]
  };
  assert.equal(hodBatchAttendance(input).subjects[0].averagePresent.percentage, 0);
  const allHistories = hodBatchAttendance({ ...input, includeAllHistories: true });
  assert.equal(allHistories.subjects[0].averagePresent.percentage, 25);
  assert.equal(allHistories.subjects[0].totalDays, 4);
});

test('matches uploaded roster entries to student accounts by name and enrollment', () => {
  const studentsByBatch = studentIdsByBatch({
    batches: ['D1'],
    students: [
      { _id: 'student-1', name: 'Asha Patel', rollNo: 'EN-01', studentBatches: [] }
    ],
    rosterFiles: [
      file('student-list', 'Batch_D1_Students.csv', 'Student Name,Enrollment Number\r\nAsha Patel,EN-01')
    ]
  });

  assert.deepEqual([...studentsByBatch.get('D1')], ['student-1']);
});

test('keeps a training batch master sheet separate from department batch subjects and students', () => {
  const batchData = {
    batches: ['D1', 'T1'],
    subjects: [
      { batch: 'D1', code: 'DEPT', name: 'Department Subject' },
      { batch: 'T1', code: 'OLD', name: 'Department Upload Subject' },
      { batch: 'T1', code: 'APT', name: 'Aptitude', trainingLecture: true },
      { batch: 'T1', code: 'DSA', name: 'Data Structures', trainingLecture: true }
    ]
  };
  const result = batchAttendanceMasterSheet({
    batch: 'T1',
    batchData,
    students: [
      { _id: 'student-a', name: 'Asha Patel', rollNo: '05EN01', studentBatches: ['T1'] },
      { _id: 'student-dept', name: 'Department Student', rollNo: '05EN03', studentBatches: ['D1'] }
    ],
    rosterFiles: [
      file('student-list', 'Batch_T1_Students.csv', [
        'Student Name,Enrollment Number',
        'Asha Patel,05EN01',
        'Ravi Kumar,05EN02'
      ].join('\r\n')),
      file('student-list', 'Batch_D1_Students.csv', [
        'Student Name,Enrollment Number',
        'Department Student,05EN03'
      ].join('\r\n'))
    ],
    histories: [
      { code: 'DEPT', date: '2026-12-03', students: [{ id: 'student-dept', rollNo: '05EN03' }] },
      { code: 'APT', date: '2026-12-01', students: [{ id: 'student-a', rollNo: '05EN01' }] },
      { code: 'APT', date: '2026-12-02', students: [] },
      { code: 'DSA', date: '2026-12-02', students: [{ id: 'student-a', rollNo: '05EN01' }] }
    ]
  });

  assert.deepEqual(result.subjects.map(subject => [subject.code, subject.totalDays]), [['APT', 2], ['DSA', 1]]);
  assert.deepEqual(result.students.map(student => [
    student.name,
    student.enrollmentNo,
    student.attendanceBySubject.apt.percentage,
    student.attendanceBySubject.dsa.percentage,
    student.totalPresent,
    student.totalClasses,
    student.percentage
  ]), [
    ['Asha Patel', '05EN01', 50, 100, 2, 3, 66.7],
    ['Ravi Kumar', '05EN02', 0, 0, 0, 3, 0]
  ]);
  assert.deepEqual(result.overallAttendance, { present: 2, total: 6, percentage: 33.3 });
  assert.deepEqual(batchSubjectsForMasterSheet({ batch: 'T1', batchData }).map(subject => subject.code), ['APT', 'DSA']);
});

test('builds a subject master sheet with per-class attendance and totals for its batch roster', () => {
  const batchData = {
    batches: ['D1', 'T1'],
    subjects: [
      { batch: 'D1', code: 'CS501', name: 'TOC' },
      { batch: 'T1', code: 'CS501', name: 'Training TOC', trainingLecture: true }
    ]
  };
  const students = [
    { _id: 'student-a', name: 'Asha Patel', rollNo: 'EN01', studentBatches: ['D1'] },
    { _id: 'student-b', name: 'Ravi Kumar', rollNo: 'EN02', studentBatches: ['D1'] },
    { _id: 'student-t', name: 'Training Student', rollNo: 'TN01', studentBatches: ['T1'] }
  ];
  const sheet = batchSubjectAttendanceMasterSheet({
    batch: 'D1',
    subjectCode: 'CS501',
    batchData,
    students,
    rosterFiles: [],
    histories: [
      { _id: 'history-2', code: 'CS501', date: '2026-12-02', lectureNo: 2, students: [{ id: 'student-a', rollNo: 'EN01' }] },
      { _id: 'history-1', code: 'CS501', date: '2026-12-01', lectureNo: 1, students: [{ id: 'student-b', rollNo: 'EN02' }] }
    ]
  });

  assert.deepEqual(sheet.classes, [
    { id: 'history-1', date: '2026-12-01', lectureNo: 1 },
    { id: 'history-2', date: '2026-12-02', lectureNo: 2 }
  ]);
  assert.deepEqual(sheet.students.map(student => [
    student.id,
    student.name,
    student.enrollmentNo,
    student.attendance,
    student.totalPresent,
    student.totalClasses,
    student.percentage
  ]), [
    ['student-a', 'Asha Patel', 'EN01', [false, true], 1, 2, 50],
    ['student-b', 'Ravi Kumar', 'EN02', [true, false], 1, 2, 50]
  ]);
  assert.deepEqual(sheet.overallAttendance, { present: 2, total: 4, percentage: 50 });
  assert.equal(batchSubjectAttendanceMasterSheet({
    batch: 'D1',
    subjectCode: 'CS999',
    batchData,
    students,
    rosterFiles: [],
    histories: []
  }), null);
});


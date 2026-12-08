const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeFacultySubjectHistory, overallAttendancePercentage, studentDashboardReportData } = require('../utils/studentAttendance');

test('faculty subject history contributes present and absent classes to student summaries', () => {
  const summary = {
    threshold: 75,
    overall: { present: 2, absent: 0, total: 2, percentage: 100 },
    subjects: [{
      id: 'existing-subject',
      code: 'CD-501',
      name: 'Existing subject',
      present: 2,
      absent: 0,
      excused: 0,
      total: 2,
      percentage: 100,
      low: false
    }]
  };
  const histories = [
    { code: 'CD-501', date: '2026-10-31', students: [{ id: 'student-1' }] },
    { code: 'CD-501', date: '2026-10-30', students: [] },
    { code: 'CD-502', date: '2026-11-01', students: [] },
    { code: 'CD-999', date: '2026-11-02', students: [] }
  ];
  const uploadedSubjects = [
    { code: 'CD-501', name: 'Existing subject' },
    { code: 'CD-502', name: 'New subject' }
  ];

  mergeFacultySubjectHistory(
    summary,
    histories,
    uploadedSubjects,
    'student-1'
  );

  assert.deepEqual(summary.overall, { present: 3, absent: 2, total: 5, percentage: 60 });
  assert.equal(summary.subjects.length, 2);
  assert.equal(uploadedSubjects[0].presentClasses, 3);
  assert.equal(uploadedSubjects[0].totalClasses, 4);
  assert.equal(uploadedSubjects[1].presentClasses, 0);
  assert.equal(uploadedSubjects[1].totalClasses, 1);
  assert.equal(summary.subjects.find(subject => subject.code === 'CD-501').total, 4);
  assert.equal(summary.subjects.find(subject => subject.code === 'CD-501').percentage, 75);
  assert.deepEqual(
    summary.subjects.find(subject => subject.code === 'CD-502'),
    {
      id: 'CD-502',
      code: 'CD-502',
      name: 'New subject',
      present: 0,
      absent: 1,
      excused: 0,
      total: 1,
      percentage: 0,
      low: true
    }
  );
});

test('faculty history is included in recent attendance with the matching status', () => {
  const summary = { threshold: 75, overall: { present: 0, absent: 0, total: 0, percentage: null }, subjects: [], recent: [] };

  mergeFacultySubjectHistory(
    summary,
    [{ code: 'CD-501', date: '2026-11-01', students: [{ id: 'student-1' }] }],
    [{ code: 'CD-501', name: 'Subject 501' }],
    'student-1'
  );

  assert.equal(summary.recent.length, 1);
  assert.equal(summary.recent[0].status, 'present');
  assert.equal(summary.recent[0].subject.code, 'CD-501');
});

test('approved other-attendance lectures increase attended count without increasing total classes', () => {
  const summary = {
    otherAttendance: 3,
    threshold: 75,
    overall: { present: 2, absent: 1, total: 3, percentage: 66.7 },
    subjects: []
  };

  mergeFacultySubjectHistory(summary, [], [], 'student-1');

  assert.equal(summary.overall.present, 5);
  assert.equal(summary.overall.absent, 1);
  assert.equal(summary.overall.total, 3);
  assert.equal(summary.overall.percentage, 100);
});

test('student history matches an older account using its enrollment number', () => {
  const summary = {
    threshold: 75,
    overall: { present: 0, absent: 0, total: 0, percentage: null },
    subjects: []
  };

  mergeFacultySubjectHistory(
    summary,
    [{ code: 'CS501', date: '2026-12-01', students: [{ id: 'previous-id', rollNo: '0173CD241056' }] }],
    [{ code: 'CS501', name: 'Aptitude' }],
    'current-id',
    '0173-CD-241056'
  );

  assert.deepEqual(summary.overall, { present: 1, absent: 0, total: 1, percentage: 100 });
});

test('overall student attendance combines dashboard records and uploaded-subject history', () => {
  const percentage = overallAttendancePercentage({
    present: 2,
    absent: 1,
    histories: [
      { code: 'CD-501', students: [{ id: 'student-1' }] },
      { code: 'CD-501', students: [] },
      { code: 'CD-501', students: [] }
    ],
    uploadedSubjects: [{ code: 'CD-501' }],
    studentId: 'student-1'
  });

  assert.equal(percentage, 50);
  assert.equal(overallAttendancePercentage({ studentId: 'student-1' }), null);
});

test('student report data matches dashboard totals and includes uploaded and recorded subjects', () => {
  const report = studentDashboardReportData({
    overall: { present: 5, absent: 5, percentage: 50 },
    otherAttendance: 1,
    recent: [{ date: '2026-12-01', status: 'present', subject: { code: 'CS501' } }],
    subjects: [
      { code: 'CS501', name: 'TOC', present: 2, absent: 1, total: 3 },
      { code: 'TR101', name: 'Training', trainingLecture: true, present: 3, absent: 4, total: 7 }
    ]
  }, [
    { code: 'CS501', name: 'Theory of Computation', totalClasses: 3 },
    { code: 'UP101', name: 'Uploaded only', totalClasses: 0 }
  ], {
    name: 'Asha Patel',
    rollNo: 'EN-01'
  });

  assert.deepEqual(report.student, {
    name: 'Asha Patel',
    rollNo: 'EN-01',
    averageAttendance: 50,
    totalAttended: 5,
    otherAttendance: 1,
    attendedBySubject: { cs501: 2, tr101: 3 },
    absentBySubject: { cs501: 1, tr101: 4 },
    recent: [{ date: '2026-12-01', status: 'present', subject: { code: 'CS501' } }]
  });
  assert.deepEqual(report.subjects.map(subject => [subject.code, subject.totalClasses]), [
    ['CS501', 3],
    ['UP101', 0],
    ['TR101', 7]
  ]);
});

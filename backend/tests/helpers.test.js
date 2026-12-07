const test = require('node:test'), assert = require('node:assert');
const { csvCell, pct, dateIsFuture, sortStudentsByRollNo, sortStudentsByAttendanceSection } = require('../utils/helpers');
const XLSX = require('@e965/xlsx'), { excelRows, spreadsheetRows, writeSpreadsheetRows } = require('../utils/excel');
const { planClassSync } = require('../utils/classSync');
const { planSubjectSync } = require('../utils/subjectSync');
const { uploadedSubjectsForStudent, uploadedSubjectsFromFiles, branchMatches } = require('../utils/uploadedSubjects');
const { inferDepartmentCampus } = require('../utils/campusForDepartment');
const { averageAttendance, averageRecentAttendance, averageAttendanceBySection, averageOfSubjectPercentages } = require('../utils/facultyAttendance');
test('csv escapes quotes and blocks formula injection', () => { assert.strictEqual(csvCell('=1+1'), "'=1+1"); assert.strictEqual(csvCell('a,"b"'), '"a,""b"""'); });
test('percentage ignores zero totals', () => { assert.strictEqual(pct(0, 0), null); assert.strictEqual(pct(3, 1), 75); });
test('student lists sort by roll number and place missing roll numbers last', () => {
  const students = [
    { name: 'Student 1056', rollNo: '0173CD241056' },
    { name: 'Student 1055', rollNo: '0173CD241055' },
    { name: 'No roll number', rollNo: '' }
  ];
  assert.deepStrictEqual(sortStudentsByRollNo(students).map(student => student.name), [
    'Student 1055',
    'Student 1056',
    'No roll number'
  ]);
});
test('student lists group Birt before Birts and sort roll numbers within each group', () => {
  const students = [
    { name: 'Birts without roll', attendanceSection: 'Birts', rollNo: '' },
    { name: 'Birts 2', attendanceSection: 'Birts', rollNo: '2' },
    { name: 'Birt 10', attendanceSection: 'Birt', rollNo: '10' },
    { name: 'Birt without roll', attendanceSection: 'Birt', rollNo: '' },
    { name: 'Birt 2', attendanceSection: 'Birt', rollNo: '2' }
  ];
  assert.deepStrictEqual(
    sortStudentsByAttendanceSection(students).map(student => student.name),
    ['Birt 2', 'Birt 10', 'Birt without roll', 'Birts 2', 'Birts without roll']
  );
});
test('average subject attendance is present student-slots divided by all student-slots', () => {
  const result = averageAttendance({ presentTotal: 5 * 10, studentTotal: 10 * 10, totalDays: 10 });
  assert.deepStrictEqual(result, { present: 5, total: 10, percentage: 50 });
});
test('faculty average is the mean of displayed subject percentages', () => {
  assert.strictEqual(averageOfSubjectPercentages([50, 50, 50, 100]), 62.5);
  assert.strictEqual(averageOfSubjectPercentages([50, null, 100]), 75);
  assert.strictEqual(averageOfSubjectPercentages([]), null);
});
test('average subject attendance uses only the latest three histories', () => {
  const histories = [
    { date: '2026-11-01', createdAt: '2026-11-01T10:00:00Z', students: ['a'], totalStudents: 2 },
    { date: '2026-11-02', createdAt: '2026-11-02T10:00:00Z', students: ['a'], totalStudents: 2 },
    { date: '2026-11-03', createdAt: '2026-11-03T10:00:00Z', students: ['a'], totalStudents: 2 },
    { date: '2026-11-04', createdAt: '2026-11-04T10:00:00Z', students: [], totalStudents: 2 },
    { date: '2026-11-05', createdAt: '2026-11-05T10:00:00Z', students: [], totalStudents: 2 },
    { date: '2026-11-06', createdAt: '2026-11-06T10:00:00Z', students: [], totalStudents: 2 }
  ];
  assert.deepStrictEqual(averageRecentAttendance(histories, 0), { present: 0, total: 2, percentage: 0 });
});
test('recent average uses the current roster size for legacy histories', () => {
  const histories = [
    { date: '2026-11-01', createdAt: '2026-11-01T10:00:00Z', students: ['a'] },
    { date: '2026-11-02', createdAt: '2026-11-02T10:00:00Z', students: [] }
  ];
  assert.deepStrictEqual(averageRecentAttendance(histories, 2), { present: 0.5, total: 2, percentage: 25 });
});
test('department average uses at most three histories across ten students', () => {
  const histories = [
    { date: '2026-11-01', createdAt: '2026-11-01T10:00:00Z', students: Array.from({ length: 5 }, (_, index) => String(index)), totalStudents: 10 },
    { date: '2026-11-02', createdAt: '2026-11-02T10:00:00Z', students: Array.from({ length: 5 }, (_, index) => String(index)), totalStudents: 10 },
    { date: '2026-11-03', createdAt: '2026-11-03T10:00:00Z', students: Array.from({ length: 5 }, (_, index) => String(index)), totalStudents: 10 }
  ];
  assert.deepStrictEqual(averageRecentAttendance(histories, 10), { present: 5, total: 10, percentage: 50 });
});
test('section averages use section rosters and identify legacy history students by roster', () => {
  const roster = [
    { id: 'birt-1', attendanceSection: 'Birt' },
    { id: 'birt-2', attendanceSection: 'Birt' },
    { id: 'birts-1', attendanceSection: 'Birts' }
  ];
  const histories = [
    { date: '2026-11-02', students: [{ id: 'birt-1' }, { id: 'birts-1' }] },
    { date: '2026-11-01', students: [{ id: 'birt-1' }, { id: 'birt-2' }] }
  ];
  assert.deepStrictEqual(averageAttendanceBySection(histories, roster), {
    Birt: { present: 1.5, total: 2, percentage: 75 },
    Birts: { present: 0.5, total: 1, percentage: 50 }
  });
});
test('section averages match recreated students by a unique roll number in older histories', () => {
  const roster = [
    { id: 'new-birt-id', rollNo: 'ROLL-1', attendanceSection: 'Birt' },
    { id: 'birts-id', rollNo: 'ROLL-2', attendanceSection: 'Birts' }
  ];
  const histories = [{
    date: '2026-11-02',
    students: [{ id: 'old-birt-id', rollNo: 'roll-1' }]
  }];
  assert.deepStrictEqual(averageAttendanceBySection(histories, roster), {
    Birt: { present: 1, total: 1, percentage: 100 },
    Birts: { present: 0, total: 1, percentage: 0 }
  });
});
test('enrollment prefix takes precedence over an incorrect stored attendance section', () => {
  const roster = [
    { id: 'student-1', rollNo: '0173CD241056', attendanceSection: 'Birts' },
    { id: 'student-2', rollNo: '05CD241056', attendanceSection: 'Birt' }
  ];
  const histories = [{
    date: '2026-11-02',
    students: [
      { id: 'student-1', rollNo: '0173CD241056', attendanceSection: 'Birts' },
      { id: 'student-2', rollNo: '05CD241056', attendanceSection: 'Birt' }
    ]
  }];
  assert.deepStrictEqual(averageAttendanceBySection(histories, roster), {
    Birt: { present: 1, total: 1, percentage: 100 },
    Birts: { present: 1, total: 1, percentage: 100 }
  });
});
test('future attendance date check uses the faculty local timezone offset', () => {
  const now = new Date();
  const localNow = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  const today = `${localNow.getUTCFullYear()}-${String(localNow.getUTCMonth() + 1).padStart(2, '0')}-${String(localNow.getUTCDate()).padStart(2, '0')}`;
  const tomorrowDate = new Date(`${today}T00:00:00Z`);
  tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
  const tomorrow = tomorrowDate.toISOString().slice(0, 10);
  assert.strictEqual(dateIsFuture(today, now.getTimezoneOffset()), false);
  assert.strictEqual(dateIsFuture(tomorrow, now.getTimezoneOffset()), true);
});
test('Excel upload parser reads the first worksheet as rows', () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Class', 'Department'], ['A', 'Science']]), 'Classes');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  assert.deepStrictEqual(excelRows(buffer), [['Class', 'Department'], ['A', 'Science']]);
});
test('Excel upload parser reads legacy XLS workbooks', () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Code', 'Subject'], ['CS1', 'Computer Science']]), 'Subjects');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xls' });
  assert.deepStrictEqual(excelRows(buffer), [['Code', 'Subject'], ['CS1', 'Computer Science']]);
});
test('Excel upload parser rejects non-workbook data', () => {
  assert.throws(() => excelRows(Buffer.from('not an Excel file')), /Invalid Excel workbook/);
});
test('generic CSV preview and edit preserve quoted delimiters and whitespace', () => {
  const rows = spreadsheetRows(Buffer.from('"A; B"; C\r\n"  keep spaces  ";"a,b"\r\n'), '.csv');
  assert.deepStrictEqual(rows, [['A; B', ' C'], ['  keep spaces  ', 'a,b']]);
  const updated = writeSpreadsheetRows(rows, '.csv');
  assert.deepStrictEqual(spreadsheetRows(updated, '.csv'), rows);
});
test('generic spreadsheet editing round-trips XLS and XLSX', () => {
  for (const extension of ['.xls', '.xlsx']) {
    const updated = writeSpreadsheetRows([['Column 1', 'Column 2'], ['Value', 'Edited']], extension);
    assert.deepStrictEqual(spreadsheetRows(updated, extension), [['Column 1', 'Column 2'], ['Value', 'Edited']]);
  }
});
test('class CSV sync preserves duplicate rows and removes only excess copies', () => {
  const existing = [
    { _id: 'one', name: 'A', department: 'dept', semester: 'sem' },
    { _id: 'two', name: 'A', department: 'dept', semester: 'sem' },
    { _id: 'old', name: 'B', department: 'dept', semester: 'sem' }
  ];
  const desired = [
    { name: 'A', department: 'dept', semester: 'sem' },
    { name: 'A', department: 'dept', semester: 'sem' },
    { name: 'C', department: 'dept', semester: 'sem' }
  ];
  const plan = planClassSync(existing, desired);
  assert.strictEqual(plan.retained, 2);
  assert.deepStrictEqual(plan.toCreate, [{ name: 'C', department: 'dept', semester: 'sem' }]);
  assert.deepStrictEqual(plan.desiredSectionIds, ['two', 'one', null]);
  assert.deepStrictEqual(plan.obsoleteIds, ['old']);
});
test('class CSV sync marks removed duplicate class rows for deletion', () => {
  const existing = [
    { _id: 'linked', name: 'A', department: 'dept', semester: 'sem' },
    { _id: 'unlinked', name: 'A', department: 'dept', semester: 'sem' }
  ];
  const plan = planClassSync(existing, [{ name: 'A', department: 'dept', semester: 'sem' }]);
  assert.strictEqual(plan.retained, 1);
  assert.deepStrictEqual(plan.desiredSectionIds, ['unlinked']);
  assert.deepStrictEqual(plan.obsoleteIds, ['linked']);
});
test('class CSV sync keys otherwise identical classes by campus', () => {
  const existing = [{ _id: 'birt', name: 'CSE-A', department: 'dept', semester: 'sem', campus: 'BIRT' }];
  const plan = planClassSync(existing, [{ name: 'CSE-A', department: 'dept', semester: 'sem', campus: 'BIST' }]);
  assert.deepStrictEqual(plan.toCreate, [{ name: 'CSE-A', department: 'dept', semester: 'sem', campus: 'BIST' }]);
  assert.deepStrictEqual(plan.obsoleteIds, ['birt']);
});
test('class CSV sync preserves existing class records when adding branch data', () => {
  const plan = planClassSync(
    [{ _id: 'existing', name: 'CSE-A', department: 'dept', semester: 'sem', campus: 'BIRT' }],
    [{ name: 'CSE-A', department: 'dept', semester: 'sem', campus: 'BIRT', branch: 'Data Science' }]
  );
  assert.deepStrictEqual(plan.desiredSectionIds, ['existing']);
  assert.deepStrictEqual(plan.toUpdate, [{ _id: 'existing', branch: 'Data Science' }]);
  assert.deepStrictEqual(plan.toCreate, []);
  assert.deepStrictEqual(plan.obsoleteIds, []);
});
test('class registration branch matching accepts branch labels and rejects other branches', () => {
  assert.strictEqual(branchMatches('CSE-Data Science', 'Data Science'), true);
  assert.strictEqual(branchMatches('Cyber Security', 'Cyber Security'), true);
  assert.strictEqual(branchMatches('Mechanical', 'Data Science'), false);
});
test('subject CSV sync preserves duplicate rows and removes subjects missing from the file', () => {
  const existing = [
    { _id: 'one', code: 'CS1', name: 'Programming', semester: 'sem1' },
    { _id: 'two', code: 'CS1', name: 'Programming', semester: 'sem1' },
    { _id: 'old', code: 'CS2', name: 'Math', semester: 'sem1' }
  ];
  const desired = [
    { code: 'CS1', name: 'Programming', department: 'dept', semester: 'sem1' },
    { code: 'CS1', name: 'Programming', department: 'dept', semester: 'sem1' },
    { code: 'CS3', name: 'Data', department: 'dept', semester: 'sem1' }
  ];
  const plan = planSubjectSync(existing, desired);
  assert.strictEqual(plan.retained, 2);
  assert.deepStrictEqual(plan.desiredSubjectIds, ['two', 'one', null]);
  assert.deepStrictEqual(plan.toCreate, [{ code: 'CS3', name: 'Data', department: 'dept', semester: 'sem1' }]);
  assert.deepStrictEqual(plan.obsoleteIds, ['old']);
});
test('subject CSV sync marks removed duplicate subject rows for deletion', () => {
  const existing = [
    { _id: 'linked', code: 'CS1', name: 'Programming', semester: 'sem1' },
    { _id: 'unlinked', code: 'CS1', name: 'Programming', semester: 'sem1' }
  ];
  const plan = planSubjectSync(existing, [{ code: 'CS1', name: 'Programming', department: 'dept', semester: 'sem1' }]);
  assert.strictEqual(plan.retained, 1);
  assert.deepStrictEqual(plan.desiredSubjectIds, ['unlinked']);
  assert.deepStrictEqual(plan.obsoleteIds, ['linked']);
});
test('student subject lists match branch and semester regardless of HOD department', () => {
  const files = [{
    fileName: 'subject_list.csv',
    content: Buffer.from([
      'Branch,Semester,Subject Code',
      'CSE-Data Science,5th,CD-501',
      'CSE-Data Science,5th,CD-502',
      'IT-Data Science,5th,CD-503',
      'CSE-Data Science,3rd,CD-301',
      'Mechanical,5th,ME-501'
    ].join('\r\n'))
  }];
  assert.deepStrictEqual(uploadedSubjectsForStudent({
    files,
    semester: 5,
    branch: 'Data Science'
  }), [
    { code: 'CD-501', name: '', semester: 5 },
    { code: 'CD-502', name: '', semester: 5 },
    { code: 'CD-503', name: '', semester: 5 }
  ]);
});
test('student subject list parser finds headers after a leading title row', () => {
  const files = [{
    fileName: 'subject_list.csv',
    content: Buffer.from([
      'CSE-DS Subject List',
      'Branch,Semester,Subject Code',
      'CSE-Data Science,5th,CD-501',
      'CSE-Data Science,5th,CD-502',
      'CSE-Data Science,5th,CD-503',
      'CSE-Data Science,5th,CD-504'
    ].join('\r\n'))
  }];
  assert.deepStrictEqual(uploadedSubjectsForStudent({
    files,
    semester: 5,
    branch: 'Data Science'
  }).map(subject => subject.code), ['CD-501', 'CD-502', 'CD-503', 'CD-504']);
});
test('faculty catalog reads every branch and semester from campus subject uploads', () => {
  const files = [{
    fileName: 'subject_list.csv',
    content: Buffer.from([
      'Branch,Semester,Subject Code',
      'CSE-Data Science,5th,CD-501',
      'CSE-Data Science,5th,CD-502',
      'CSE-Data Science,5th,CD-503',
      'CSE-Data Science,5th,CD-504',
      'Mechanical,3rd,ME-301'
    ].join('\r\n'))
  }];
  assert.deepStrictEqual(uploadedSubjectsFromFiles({ files }).map(subject => subject.code), [
    'CD-501', 'CD-502', 'CD-503', 'CD-504', 'ME-301'
  ]);
});
test('student subject lists without a branch column match by semester', () => {
  const files = [{
    fileName: 'subjects.csv',
    content: Buffer.from('Subject Code,Subject Name,Semester\nCD-501,Data Systems,5th\nCD-301,Data Systems,3rd')
  }];
  assert.deepStrictEqual(uploadedSubjectsForStudent({
    files,
    semester: 5,
    branch: 'Data Science'
  }), [{ code: 'CD-501', name: 'Data Systems', semester: 5 }]);
});
test('student subject list reads subject names and fills blank names from another upload', () => {
  const files = [
    {
      fileName: 'latest_subjects.csv',
      content: Buffer.from('Branch,Semester,Subject Code,Subject Name\nData Science,5,CD-501,')
    },
    {
      fileName: 'older_subjects.csv',
      content: Buffer.from('Branch,Semester,Subject Code,Subject Name\nData Science,5,CD-501,Data Systems')
    }
  ];
  assert.deepStrictEqual(uploadedSubjectsForStudent({
    files,
    semester: 5,
    branch: 'Data Science'
  }), [{ code: 'CD-501', name: 'Data Systems', semester: 5 }]);
});
test('student subject list includes training lectures without subject codes', () => {
  const files = [{
    fileName: 'subject_list.csv',
    content: Buffer.from([
      'Branch,Semester,Subject Code,Subject Name',
      'CSE-Data Science,5th,,aptitude(t4)',
      'CSE-Data Science,5th,,communication(t4)',
      'CSE-Data Science,5th,,dsa(t4)'
    ].join('\r\n'))
  }];
  assert.deepStrictEqual(uploadedSubjectsForStudent({
    files,
    semester: 5,
    branch: 'Data Science'
  }), [
    { code: 'aptitude(t4)', name: 'aptitude(t4)', trainingLecture: true, semester: 5 },
    { code: 'communication(t4)', name: 'communication(t4)', trainingLecture: true, semester: 5 },
    { code: 'dsa(t4)', name: 'dsa(t4)', trainingLecture: true, semester: 5 }
  ]);
});
test('department campus is inferred only when its class list has one campus', () => {
  assert.strictEqual(inferDepartmentCampus(['BIRT', 'BIRT']), 'BIRT');
  assert.strictEqual(inferDepartmentCampus(['BIRT', 'BIRTS']), undefined);
  assert.strictEqual(inferDepartmentCampus([]), undefined);
});

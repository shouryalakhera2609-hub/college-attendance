const test = require('node:test');
const assert = require('node:assert/strict');
const { parseStudentRosterFile, normalizeBatch, attendanceSectionFromEnrollment } = require('../utils/studentRoster');

const file = (fileName, text) => ({
  fileName,
  content: Buffer.from(text, 'utf8')
});

test('parses roster headers after a batch label and normalizes identity values', () => {
  const roster = parseStudentRosterFile(file(
    'students.csv',
    'Batch Name: D1,,\r\nS.No.,Student Name,Enrollment No.\r\n1,Aaditya Jain,0173CS241001\r\n'
  ));
  assert.equal(roster.batch, 'D1');
  assert.deepEqual(roster.entries.map(({ name, enrollmentNo, normalizedName, normalizedEnrollment }) => ({
    name, enrollmentNo, normalizedName, normalizedEnrollment
  })), [{
    name: 'Aaditya Jain',
    enrollmentNo: '0173CS241001',
    normalizedName: 'aadityajain',
    normalizedEnrollment: '0173cs241001'
  }]);
});

test('uses batch from filename when the CSV has a different layout', () => {
  const roster = parseStudentRosterFile(file(
    'Batch_T1_Students_List.csv',
    'S.No.,Full Name,Enrolment Number\r\n1,Neha Sharma,T10023\r\n'
  ));
  assert.equal(roster.batch, 'T1');
  assert.equal(roster.entries[0].normalizedEnrollment, 't10023');
});

test('normalizes section labels and does not infer a batch from enrollment values', () => {
  assert.equal(normalizeBatch('Section D1'), 'D1');
  assert.equal(normalizeBatch('Enrollment 0173CS241001'), '');
});

test('maps enrollment prefixes to Birt and Birts attendance sections', () => {
  assert.equal(attendanceSectionFromEnrollment('0173CD241056'), 'Birt');
  assert.equal(attendanceSectionFromEnrollment('05CS241056'), 'Birts');
  assert.equal(attendanceSectionFromEnrollment('EN-01'), undefined);
});
const test = require('node:test');
const assert = require('node:assert/strict');
const { comparePresentLists, selectSecondAttendanceSession } = require('../utils/bunkComparison');

test('bunk comparison finds morning students missing after lunch', () => {
  const bunkIds = comparePresentLists(
    ['student-1', 'student-2', 'student-3'],
    ['student-2', 'student-3', 'student-4']
  );
  assert.deepEqual(bunkIds, ['student-1']);
});

test('bunk comparison handles empty attendance lists', () => {
  assert.deepEqual(comparePresentLists([], ['student-1']), []);
  assert.deepEqual(comparePresentLists(['student-1'], []), ['student-1']);
  assert.deepEqual(comparePresentLists(null, null), []);
});

test('student present in morning second lecture and absent in afternoon second lecture appears as bunk', () => {
  const morningPresent = ['shourya-id'];
  const afternoonPresent = [];
  assert.deepEqual(comparePresentLists(morningPresent, afternoonPresent), ['shourya-id']);
});

test('selects the second submitted attendance for a class', () => {
  const sessions = [
    { _id: 'third', period: 3, submittedAt: new Date('2026-11-09T04:30:00Z') },
    { _id: 'first', period: 1, submittedAt: new Date('2026-11-09T03:30:00Z') },
    { _id: 'second', period: 2, submittedAt: new Date('2026-11-09T04:00:00Z') }
  ];
  assert.equal(selectSecondAttendanceSession(sessions)._id, 'second');
  assert.equal(selectSecondAttendanceSession(sessions.slice(0, 1))?._id || null, null);
});

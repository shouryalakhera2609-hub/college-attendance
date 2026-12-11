const test = require('node:test');
const assert = require('node:assert/strict');
const { uploadedBatchSubjectsFromFiles } = require('../utils/uploadedSubjects');

const file = (kind, fileName, text) => ({
  kind,
  fileName,
  department: { name: 'Computer Science' },
  content: Buffer.from(text, 'utf8')
});

test('returns subjects for every roster batch across department and training files', () => {
  const files = [
    file('department-csv', 'department.csv', [
      'Section,Subject 1,Subject 2',
      'Section D1,CS501 (TOC) (D1),Minor Project (D1)',
      'Section D2,CS601 (D2),'
    ].join('\r\n')),
    file('training-csv', 'training.csv', [
      'Section,Subject 1,Subject 2',
      'Section T1,DSA (T1),Communication (T1)',
      'Section T2,Java (T2),'
    ].join('\r\n'))
  ];
  assert.deepEqual(uploadedBatchSubjectsFromFiles({ files, batches: ['D1', 'T1'] }), [
    { code: 'CS501', name: 'TOC', originalName: 'CS501 (TOC) (D1)', department: 'Computer Science', batch: 'D1' },
    { code: 'Minor Project', name: 'Minor Project', originalName: 'Minor Project (D1)', department: 'Computer Science', batch: 'D1' },
    { code: 'Communication', name: 'Communication', originalName: 'Communication (T1)', trainingLecture: true, department: 'Computer Science', batch: 'T1' },
    { code: 'DSA', name: 'DSA', originalName: 'DSA (T1)', trainingLecture: true, department: 'Computer Science', batch: 'T1' }
  ]);
});

test('preserves the original aptitude label from the batch subject list', () => {
  const files = [
    file('training-csv', 'training.csv', [
      'Section,Subject 1',
      'Section T1,Aptitude(T1)'
    ].join('\r\n'))
  ];
  assert.deepEqual(uploadedBatchSubjectsFromFiles({ files, batches: ['T1'] }), [
    { code: 'Aptitude', name: 'Aptitude', originalName: 'Aptitude(T1)', trainingLecture: true, department: 'Computer Science', batch: 'T1' }
  ]);
});

test('matches numeric batch aliases and preserves aptitude(1)', () => {
  const files = [
    file('training-csv', 'training.csv', [
      'Section,Subject 1',
      'Section T1,Aptitude(1)'
    ].join('\r\n'))
  ];
  assert.deepEqual(uploadedBatchSubjectsFromFiles({ files, batches: ['1'] }), [
    { code: 'Aptitude', name: 'Aptitude', originalName: 'Aptitude(1)', trainingLecture: true, department: 'Computer Science', batch: 'T1' }
  ]);
});

test('does not mix D1 and T1 when searching by an exact batch', () => {
  const files = [
    file('department-csv', 'department.csv', [
      'Section,Subject 1',
      'Section D1,CS501 (D1)'
    ].join('\r\n')),
    file('training-csv', 'training.csv', [
      'Section,Subject 1',
      'Section T1,Communication (T1)'
    ].join('\r\n'))
  ];
  assert.deepEqual(uploadedBatchSubjectsFromFiles({ files, batches: ['d1'] }).map(subject => subject.code), ['CS501']);
  assert.deepEqual(uploadedBatchSubjectsFromFiles({ files, batches: ['t1'] }).map(subject => subject.code), ['Communication']);
});

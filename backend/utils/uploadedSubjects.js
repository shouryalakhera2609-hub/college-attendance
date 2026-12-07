const { spreadsheetRows } = require('./excel');
const { normalizeSubmittedBatch, batchAliases } = require('./studentRoster');

const normalize = value => String(value ?? '')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '');

const branchTokens = value => {
  const tokens = String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(token => token === 'ds' ? 'datascience' : token === 'aiml' ? 'aiml' : token);
  return tokens.flatMap((token, index) => token === 'data' && tokens[index + 1] === 'science'
    ? (tokens[index - 1] === 'data' ? [] : ['datascience'])
    : token === 'science' && tokens[index - 1] === 'data' ? [] : [token]);
};

const semesterNumber = value => {
  const match = String(value ?? '').match(/\d+/);
  return match ? Number(match[0]) : NaN;
};

const branchMatches = (rowBranch, branch) => {
  const rowTokens = branchTokens(rowBranch);
  const studentBranchTokens = branchTokens(branch);
  if (!studentBranchTokens.length || studentBranchTokens.length > rowTokens.length) return false;
  return rowTokens.some((_, index) =>
    studentBranchTokens.every((token, offset) => rowTokens[index + offset] === token)
  );
};
exports.branchMatches = branchMatches;

exports.uploadedSubjectsFromFiles = ({ files, branch, semester } = {}) => {
  const subjects = new Map();
  for (const file of files) {
    const extension = file.fileName.slice(file.fileName.lastIndexOf('.')).toLowerCase();
    let rows;
    try {
      rows = spreadsheetRows(file.content, extension);
    } catch (error) {
      if (error.status !== 400) throw error;
      console.warn(`Skipping unreadable HOD upload "${file.fileName}" in the student subject list: ${error.message}`);
      continue;
    }
    if (!rows.length) continue;

    const headerIndex = rows.slice(0, 10).findIndex(row => {
      const headers = row.map(value => normalize(value));
      return (headers.some(value => ['code', 'subjectcode', 'coursecode', 'papercode'].includes(value))
        || headers.some(value => ['name', 'subject', 'subjectname', 'coursename', 'title'].includes(value)))
        && headers.some(value => ['semester', 'semesternumber', 'sem', 'term'].includes(value));
    });
    if (headerIndex < 0) continue;

    const headers = rows[headerIndex].map(value => normalize(value));
    const codeIndex = headers.findIndex(value => ['code', 'subjectcode', 'coursecode', 'papercode'].includes(value));
    const semesterIndex = headers.findIndex(value => ['semester', 'semesternumber', 'sem', 'term'].includes(value));
    const branchIndex = headers.findIndex(value => ['branch', 'department', 'departmentname', 'course', 'stream'].includes(value));
    const nameIndex = headers.findIndex(value => ['name', 'subject', 'subjectname', 'coursename', 'title'].includes(value));
    if (semesterIndex < 0 || (codeIndex < 0 && nameIndex < 0)) continue;

    for (const row of rows.slice(headerIndex + 1)) {
      const name = nameIndex < 0 ? '' : String(row[nameIndex] ?? '').trim();
      const uploadedCode = codeIndex < 0 ? '' : String(row[codeIndex] ?? '').trim();
      const trainingLecture = !uploadedCode && Boolean(name);
      const code = uploadedCode || name;
      const rowBranch = branchIndex < 0 ? '' : String(row[branchIndex] ?? '').trim();
      const rowSemester = semesterNumber(row[semesterIndex]);
      if (!code || (semester != null && rowSemester !== semester) || (branch && branchIndex >= 0 && !branchMatches(rowBranch, branch))) continue;
      const key = normalize(code);
      if (!subjects.has(key)) {
        subjects.set(key, {
          code,
          name,
          ...(trainingLecture ? { trainingLecture: true } : {}),
          ...(file.department?.name ? { department: file.department.name } : {}),
          semester: rowSemester
        });
      } else {
        const subject = subjects.get(key);
        if (!subject.name && name) subject.name = name;
        if (!subject.department && file.department?.name) subject.department = file.department.name;
      }
    }
  }
  return [...subjects.values()].sort((a, b) => {
    if (Boolean(a.trainingLecture) !== Boolean(b.trainingLecture)) {
      return a.trainingLecture ? 1 : -1;
    }
    return a.code.localeCompare(b.code);
  });
};

exports.uploadedSubjectsForStudent = exports.uploadedSubjectsFromFiles;

const sectionHeaders = new Set(['section', 'sectionname', 'batch', 'batchname', 'class', 'classname']);
const subjectCodePattern = /^([a-z]{1,8}-?\d{2,}[a-z0-9-]*)\s*(?:\(([^()]*)\))?$/i;

const compareBatches = (left, right) =>
  left[0].localeCompare(right[0]) || Number(left.slice(1)) - Number(right.slice(1));

exports.uploadedBatchDataFromFiles = ({ files, batches } = {}) => {
  const selectedBatches = batches == null
    ? null
    : new Set(batches.flatMap(batchAliases).filter(Boolean));
  const foundBatches = new Set();
  const subjects = new Map();
  for (const file of files || []) {
    if (!['department-csv', 'training-csv'].includes(file.kind)) continue;
    const extension = file.fileName.slice(file.fileName.lastIndexOf('.')).toLowerCase();
    let rows;
    try {
      rows = spreadsheetRows(file.content, extension);
    } catch (error) {
      if (error.status !== 400) throw error;
      console.warn(`Skipping unreadable HOD upload "${file.fileName}" in the batch subject list: ${error.message}`);
      continue;
    }
    const headerIndex = rows.slice(0, 10).findIndex(row => {
      const headers = row.map(normalize);
      return sectionHeaders.has(headers[0])
        && headers.slice(1).some(header => header.startsWith('subject'));
    });
    if (headerIndex < 0) continue;

    for (const row of rows.slice(headerIndex + 1)) {
      const batch = normalizeSubmittedBatch(row[0]);
      if (!batch || (selectedBatches && !batchAliases(batch).some(alias => selectedBatches.has(alias)))) continue;
      foundBatches.add(batch);
      for (const cell of row.slice(1)) {
        const originalName = String(cell ?? '').trim();
        if (!originalName) continue;
        const value = originalName.replace(/\s*\([DT]?\s*[-_]?\s*\d{1,2}\)\s*$/i, '').trim();
        if (!value) continue;
        const match = value.match(subjectCodePattern);
        const code = match ? match[1].trim() : value;
        const name = match ? (match[2] || code).trim() : value;
        const trainingLecture = file.kind === 'training-csv';
        const key = `${batch}:${trainingLecture ? 'training' : 'department'}:${normalize(code)}`;
        if (!subjects.has(key)) {
          subjects.set(key, {
            code,
            name,
            originalName,
            ...(trainingLecture ? { trainingLecture: true } : {}),
            ...(file.department?.name ? { department: file.department.name } : {}),
            batch
          });
        }
      }
    }
  }
  return {
    batches: [...foundBatches].sort(compareBatches),
    subjects: [...subjects.values()].sort((a, b) =>
      Number(Boolean(a.trainingLecture)) - Number(Boolean(b.trainingLecture))
        || compareBatches(a.batch, b.batch)
        || a.code.localeCompare(b.code)
    )
  };
};

exports.uploadedBatchSubjectsFromFiles = options => {
  const subjects = exports.uploadedBatchDataFromFiles(options).subjects;
  const uniqueSubjects = new Map();
  for (const subject of subjects) {
    const key = `${subject.trainingLecture ? 'training' : 'department'}:${normalize(subject.code)}`;
    if (!uniqueSubjects.has(key)) uniqueSubjects.set(key, subject);
  }
  return [...uniqueSubjects.values()];
};

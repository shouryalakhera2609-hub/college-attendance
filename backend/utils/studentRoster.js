const { spreadsheetRows } = require('./excel');

const normalizeRosterValue = value => String(value ?? '')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '');

const attendanceSectionFromEnrollment = value => {
  const enrollment = normalizeRosterValue(value);
  if (enrollment.startsWith('0173')) return 'Birt';
  if (enrollment.startsWith('05')) return 'Birts';
  return undefined;
};

const normalizeBatch = value => {
  const match = String(value ?? '').match(/(?:^|[^A-Z0-9])([DT])\s*[-_]?\s*(\d{1,2})(?=$|[^A-Z0-9])/i);
  return match ? `${match[1]}${Number(match[2])}`.toUpperCase() : '';
};

const normalizeSubmittedBatch = value => {
  const normalized = normalizeBatch(value);
  if (normalized) return normalized;
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 20);
};

const batchAliases = value => {
  const normalized = normalizeSubmittedBatch(value);
  if (!normalized) return [];
  const aliases = new Set([normalized]);
  const match = normalized.match(/^([DT]?)(\d{1,2})$/i);
  if (match) aliases.add(match[2]);
  aliases.add(`T${match?.[2] || normalized}`);
  aliases.add(`D${match?.[2] || normalized}`);
  return [...aliases].filter(alias => alias);
};

const nameHeaders = new Set([
  'name', 'student', 'studentname', 'studentsname', 'studentfullname', 'studentsfullname',
  'fullstudentname', 'fullname', 'nameofstudent', 'candidatename', 'candidate'
]);
const enrollmentHeaders = new Set([
  'enrollmentno', 'enrollmentnumber', 'enrollmentid', 'enrollment',
  'enrolmentno', 'enrolmentnumber', 'enrolmentid', 'enrolment',
  'enrollno', 'enrollnumber', 'enrolno', 'enrollmentnum', 'enrolmentnum',
  'studentid', 'institutionid', 'instid',
  'rollno', 'rollnumber', 'registrationno', 'registrationnumber',
  'admissionno', 'admissionnumber', 'universityrollno'
]);

function parseStudentRosterFile(file) {
  const extension = file.fileName.slice(file.fileName.lastIndexOf('.')).toLowerCase();
  const rows = spreadsheetRows(file.content, extension);
  const batch = rows.slice(0, 5).flat().map(normalizeBatch).find(Boolean)
    || normalizeBatch(file.fileName);
  const headerIndex = rows.slice(0, 20).findIndex(row => {
    const headers = row.map(normalizeRosterValue);
    return headers.some(value => nameHeaders.has(value))
      && headers.some(value => enrollmentHeaders.has(value));
  });
  if (headerIndex < 0) return { batch, entries: [] };

  const headers = rows[headerIndex].map(normalizeRosterValue);
  const nameIndex = headers.findIndex(value => nameHeaders.has(value));
  const enrollmentIndex = headers.findIndex(value => enrollmentHeaders.has(value));
  const entries = rows.slice(headerIndex + 1).flatMap(row => {
    const name = String(row[nameIndex] ?? '').trim();
    const enrollmentNo = String(row[enrollmentIndex] ?? '').trim();
    const normalizedName = normalizeRosterValue(name);
    const normalizedEnrollment = normalizeRosterValue(enrollmentNo);
    return name && enrollmentNo && normalizedName && normalizedEnrollment
      ? [{ name, enrollmentNo, normalizedName, normalizedEnrollment, batch }]
      : [];
  });
  return { batch, entries };
}

module.exports = { normalizeRosterValue, attendanceSectionFromEnrollment, normalizeBatch, normalizeSubmittedBatch, batchAliases, parseStudentRosterFile };
const { normalizeBatch, normalizeSubmittedBatch, normalizeRosterValue, parseStudentRosterFile } = require('./studentRoster');

const normalizeCode = value => String(value || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
const roundOneDecimal = value => Math.round(value * 10) / 10;
const normalizeEnrollment = value => {
  const normalized = normalizeRosterValue(value);
  return normalized === 'na' ? '' : normalized;
};

const recentForCode = (historiesByCode, code) => (historiesByCode.get(normalizeCode(code)) || [])
  .slice()
  .sort((left, right) => String(right.date).localeCompare(String(left.date))
    || new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime())
  .slice(0, 3);

function presentStudentIds(history, studentIds, idsByEnrollment) {
  const presentIds = new Set();
  for (const attendee of history.students || []) {
    const id = String(attendee.id || '');
    if (studentIds.has(id)) {
      presentIds.add(id);
      continue;
    }
    const enrollment = normalizeEnrollment(attendee.rollNo);
    const matches = enrollment && idsByEnrollment.get(enrollment);
    if (matches?.size === 1) {
      const [matchedId] = matches;
      if (studentIds.has(matchedId)) presentIds.add(matchedId);
    }
  }
  return presentIds;
}

function averageBatchSubjectAttendance(histories, studentIds, idsByEnrollment) {
  if (!studentIds.size || !histories.length) return null;
  const presentTotal = histories.reduce((total, history) =>
    total + presentStudentIds(history, studentIds, idsByEnrollment).size, 0);
  const studentTotal = studentIds.size * histories.length;
  return {
    present: roundOneDecimal(presentTotal / histories.length),
    total: studentIds.size,
    percentage: roundOneDecimal(presentTotal / studentTotal * 100)
  };
}

function studentIdsByBatch({ batches, students, rosterFiles }) {
  const idsByBatch = new Map(batches.map(batch => [batch, new Set()]));
  const studentsByIdentity = new Map();
  for (const student of students) {
    const id = String(student._id);
    for (const batchValue of student.studentBatches || []) {
      const batch = normalizeBatch(batchValue);
      if (idsByBatch.has(batch)) idsByBatch.get(batch).add(id);
    }
    for (const enrollment of [student.rollNo, student.instId]) {
      const name = normalizeRosterValue(student.name);
      const normalizedEnrollment = normalizeRosterValue(enrollment);
      if (!name || !normalizedEnrollment) continue;
      const identity = `${name}:${normalizedEnrollment}`;
      if (!studentsByIdentity.has(identity)) studentsByIdentity.set(identity, new Set());
      studentsByIdentity.get(identity).add(id);
    }
  }
  for (const file of rosterFiles) {
    let roster;
    try {
      roster = parseStudentRosterFile(file);
    } catch (error) {
      if (error.status !== 400) throw error;
      console.warn(`Skipping unreadable student roster "${file.fileName}" in HOD batch attendance: ${error.message}`);
      continue;
    }
    const studentIds = idsByBatch.get(roster.batch);
    if (!studentIds) continue;
    for (const entry of roster.entries) {
      const identity = `${entry.normalizedName}:${entry.normalizedEnrollment}`;
      const matches = studentsByIdentity.get(identity);
      if (matches?.size === 1) {
        studentIds.add([...matches][0]);
      }
    }
  }
  return idsByBatch;
}

function hodBatchAttendance({ batchData, studentsByBatch, histories, students = [], includeAllHistories = false }) {
  const studentsById = new Map(students.map(student => [String(student._id), student]));
  const enrollmentIdsByBatch = new Map();
  for (const [batch, studentIds] of studentsByBatch) {
    const idsByEnrollment = new Map();
    for (const studentId of studentIds) {
      const student = studentsById.get(studentId);
      for (const value of [student?.rollNo, student?.instId]) {
        const enrollment = normalizeEnrollment(value);
        if (!enrollment) continue;
        if (!idsByEnrollment.has(enrollment)) idsByEnrollment.set(enrollment, new Set());
        idsByEnrollment.get(enrollment).add(studentId);
      }
    }
    enrollmentIdsByBatch.set(batch, idsByEnrollment);
  }
  const historiesByCode = new Map();
  for (const history of histories) {
    const key = normalizeCode(history.code);
    if (!historiesByCode.has(key)) historiesByCode.set(key, []);
    historiesByCode.get(key).push(history);
  }
  const historiesForCode = code => {
    const matches = historiesByCode.get(normalizeCode(code)) || [];
    if (!includeAllHistories) return recentForCode(historiesByCode, code);
    return matches.slice().sort((left, right) => String(right.date).localeCompare(String(left.date))
      || new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
  };
  const subjects = batchData.subjects.map(subject => {
    const studentIds = studentsByBatch.get(subject.batch) || new Set();
    const subjectHistories = historiesForCode(subject.code);
    return {
      ...subject,
      totalDays: subjectHistories.length,
      averagePresent: averageBatchSubjectAttendance(
        subjectHistories,
        studentIds,
        enrollmentIdsByBatch.get(subject.batch) || new Map()
      )
    };
  });
  const batches = batchData.batches.map(name => {
    const studentIds = studentsByBatch.get(name) || new Set();
    const seenCodes = new Set();
    let presentTotal = 0;
    let studentTotal = 0;
    for (const subject of batchData.subjects) {
      const code = normalizeCode(subject.code);
      if (subject.batch !== name || seenCodes.has(code)) continue;
      seenCodes.add(code);
      const recent = historiesForCode(subject.code);
      const idsByEnrollment = enrollmentIdsByBatch.get(name) || new Map();
      for (const history of recent) {
        presentTotal += presentStudentIds(history, studentIds, idsByEnrollment).size;
        studentTotal += studentIds.size;
      }
    }
    return {
      name,
      students: studentIds.size,
      subjects: batchData.subjects.filter(subject => subject.batch === name).length,
      percentage: studentTotal ? roundOneDecimal(presentTotal / studentTotal * 100) : null
    };
  });
  return { batches, subjects };
}

function batchSubjectsForMasterSheet({ batch, batchData }) {
  const normalizedBatch = normalizeSubmittedBatch(batch);
  const expectedTraining = normalizedBatch.startsWith('T');
  const expectedDepartment = normalizedBatch.startsWith('D');
  const subjectsByCode = new Map();
  for (const subject of batchData.subjects) {
    if (normalizeSubmittedBatch(subject.batch) !== normalizedBatch) continue;
    if (expectedTraining && !subject.trainingLecture) continue;
    if (expectedDepartment && subject.trainingLecture) continue;
    const key = normalizeCode(subject.code);
    if (!subjectsByCode.has(key)) subjectsByCode.set(key, subject);
  }
  return [...subjectsByCode.values()];
}

function batchRosterRowsForMasterSheet({ batch, students, rosterFiles }) {
  const normalizedBatch = normalizeSubmittedBatch(batch);
  const studentsByIdentity = new Map();
  const studentsByEnrollment = new Map();
  for (const student of students) {
    const id = String(student._id);
    const name = normalizeRosterValue(student.name);
    for (const enrollment of [student.rollNo, student.instId]) {
      const normalizedEnrollment = normalizeRosterValue(enrollment);
      if (!normalizedEnrollment) continue;
      const identity = `${name}:${normalizedEnrollment}`;
      if (!studentsByIdentity.has(identity)) studentsByIdentity.set(identity, new Set());
      studentsByIdentity.get(identity).add(id);
      if (!studentsByEnrollment.has(normalizedEnrollment)) studentsByEnrollment.set(normalizedEnrollment, new Set());
      studentsByEnrollment.get(normalizedEnrollment).add(id);
    }
  }
  const studentsByEnrollmentNumber = new Map();
  for (const file of rosterFiles) {
    let roster;
    try {
      roster = parseStudentRosterFile(file);
    } catch (error) {
      if (error.status !== 400) throw error;
      console.warn(`Skipping unreadable student roster "${file.fileName}" in batch master sheet: ${error.message}`);
      continue;
    }
    if (normalizeSubmittedBatch(roster.batch) !== normalizedBatch) continue;
    for (const entry of roster.entries) {
      if (!studentsByEnrollmentNumber.has(entry.normalizedEnrollment)) {
        const identityMatches = studentsByIdentity.get(`${entry.normalizedName}:${entry.normalizedEnrollment}`);
        const enrollmentMatches = studentsByEnrollment.get(entry.normalizedEnrollment);
        const matches = identityMatches?.size ? identityMatches : enrollmentMatches;
        studentsByEnrollmentNumber.set(entry.normalizedEnrollment, {
          name: entry.name,
          enrollmentNo: entry.enrollmentNo,
          id: matches?.size === 1 ? [...matches][0] : ''
        });
      }
    }
  }
  for (const student of students) {
    const isInBatch = (student.studentBatches || []).some(studentBatch =>
      normalizeSubmittedBatch(studentBatch) === normalizedBatch
    );
    if (!isInBatch) continue;
    const enrollmentNo = student.rollNo || student.instId || '';
    const normalizedEnrollment = normalizeRosterValue(enrollmentNo);
    if (!normalizedEnrollment || studentsByEnrollmentNumber.has(normalizedEnrollment)) continue;
    studentsByEnrollmentNumber.set(normalizedEnrollment, {
      name: student.name,
      enrollmentNo,
      id: String(student._id)
    });
  }
  return [...studentsByEnrollmentNumber.values()]
    .sort((left, right) => left.enrollmentNo.localeCompare(right.enrollmentNo, undefined, { numeric: true, sensitivity: 'base' }));
}

function batchAttendanceMasterSheet({ batch, batchData, students, rosterFiles, histories }) {
  const normalizedBatch = normalizeSubmittedBatch(batch);
  const subjects = batchSubjectsForMasterSheet({ batch: normalizedBatch, batchData });
  const roster = batchRosterRowsForMasterSheet({ batch: normalizedBatch, students, rosterFiles });
  const historiesByCode = new Map();
  for (const history of histories) {
    const key = normalizeCode(history.code);
    if (!historiesByCode.has(key)) historiesByCode.set(key, []);
    historiesByCode.get(key).push(history);
  }
  const rows = roster.map(student => {
    const attendanceBySubject = {};
    let totalClasses = 0;
    let totalPresent = 0;
    for (const subject of subjects) {
      const key = normalizeCode(subject.code);
      const subjectHistories = historiesByCode.get(key) || [];
      const present = subjectHistories.filter(history =>
        (history.students || []).some(attendee =>
          (student.id && String(attendee.id) === student.id)
          || (normalizeRosterValue(attendee.rollNo) && normalizeRosterValue(attendee.rollNo) === normalizeRosterValue(student.enrollmentNo))
        )
      ).length;
      attendanceBySubject[key] = {
        present,
        total: subjectHistories.length,
        percentage: subjectHistories.length ? roundOneDecimal(present / subjectHistories.length * 100) : null
      };
      totalPresent += present;
      totalClasses += subjectHistories.length;
    }
    return {
      name: student.name,
      enrollmentNo: student.enrollmentNo,
      attendanceBySubject,
      totalPresent,
      totalClasses,
      percentage: totalClasses ? roundOneDecimal(totalPresent / totalClasses * 100) : null
    };
  });
  const totalPresent = rows.reduce((total, student) => total + student.totalPresent, 0);
  const totalClasses = rows.reduce((total, student) => total + student.totalClasses, 0);
  return {
    batch: normalizedBatch,
    overallAttendance: {
      present: totalPresent,
      total: totalClasses,
      percentage: totalClasses ? roundOneDecimal(totalPresent / totalClasses * 100) : null
    },
    subjects: subjects.map(subject => ({
      id: normalizeCode(subject.code),
      code: subject.code,
      name: subject.name,
      trainingLecture: Boolean(subject.trainingLecture),
      totalDays: (historiesByCode.get(normalizeCode(subject.code)) || []).length
    })),
    students: rows
  };
}

function batchSubjectAttendanceMasterSheet({ batch, subjectCode, batchData, students, rosterFiles, histories }) {
  const normalizedBatch = normalizeSubmittedBatch(batch);
  const subject = batchSubjectsForMasterSheet({ batch: normalizedBatch, batchData })
    .find(item => normalizeCode(item.code) === normalizeCode(subjectCode));
  if (!subject) return null;

  const subjectHistories = histories
    .filter(history => normalizeCode(history.code) === normalizeCode(subject.code))
    .slice()
    .sort((left, right) => String(left.date).localeCompare(String(right.date))
      || (Number(left.lectureNo) || 0) - (Number(right.lectureNo) || 0)
      || new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime());
  const classes = subjectHistories.map(history => ({
    id: String(history._id),
    date: history.date,
    lectureNo: history.lectureNo || null
  }));
  const rows = batchRosterRowsForMasterSheet({
    batch: normalizedBatch,
    students,
    rosterFiles
  }).map(student => {
    const enrollmentNo = normalizeRosterValue(student.enrollmentNo);
    const attendance = subjectHistories.map(history => {
      return (history.students || []).some(attendee =>
        (student.id && String(attendee.id) === student.id)
        || (enrollmentNo && normalizeRosterValue(attendee.rollNo) === enrollmentNo)
      );
    });
    const totalPresent = attendance.filter(Boolean).length;
    return {
      id: student.id,
      name: student.name,
      enrollmentNo: student.enrollmentNo,
      attendance,
      totalPresent,
      totalClasses: classes.length,
      percentage: classes.length ? roundOneDecimal(totalPresent / classes.length * 100) : null
    };
  });
  const totalPresent = rows.reduce((total, student) => total + student.totalPresent, 0);
  const total = rows.reduce((count, student) => count + student.totalClasses, 0);
  return {
    batch: normalizedBatch,
    subject: {
      code: subject.code,
      name: subject.name,
      trainingLecture: Boolean(subject.trainingLecture)
    },
    classes,
    overallAttendance: {
      present: totalPresent,
      total,
      percentage: total ? roundOneDecimal(totalPresent / total * 100) : null
    },
    students: rows
  };
}

module.exports = {
  studentIdsByBatch,
  hodBatchAttendance,
  batchAttendanceMasterSheet,
  batchSubjectsForMasterSheet,
  batchRosterRowsForMasterSheet,
  batchSubjectAttendanceMasterSheet
};

const normalizeCode = code => String(code || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
const { normalizeRosterValue } = require('./studentRoster');
const normalizeEnrollment = value => {
  const normalized = normalizeRosterValue(value);
  return ['na', 'none', 'null', 'undefined'].includes(normalized) ? '' : normalized;
};

exports.studentDashboardReportData = (summary, uploadedSubjects, student) => {
  const attendanceByCode = new Map(summary.subjects.map(subject => [normalizeCode(subject.code), subject]));
  const listedCodes = new Set();
  const subjects = uploadedSubjects.map(subject => {
    const key = normalizeCode(subject.code);
    listedCodes.add(key);
    const attendance = attendanceByCode.get(key);
    return {
      ...subject,
      totalClasses: subject.totalClasses ?? attendance?.total ?? (attendance?.present || 0) + (attendance?.absent || 0)
    };
  });
  for (const attendance of summary.subjects) {
    const key = normalizeCode(attendance.code);
    if (listedCodes.has(key)) continue;
    subjects.push({
      code: attendance.code,
      name: attendance.name || '',
      ...(attendance.trainingLecture === true ? { trainingLecture: true } : {}),
      totalClasses: attendance.total ?? (attendance.present || 0) + (attendance.absent || 0)
    });
  }
  return {
    student: {
      name: student.name,
      rollNo: student.rollNo || '',
      averageAttendance: summary.overall.percentage,
      totalAttended: summary.overall.present,
      otherAttendance: summary.otherAttendance || 0,
      attendedBySubject: Object.fromEntries(summary.subjects.map(subject => [normalizeCode(subject.code), subject.present || 0])),
      absentBySubject: Object.fromEntries(summary.subjects.map(subject => [normalizeCode(subject.code), subject.absent || 0])),
      ...(Array.isArray(summary.recent) ? { recent: summary.recent } : {})
    },
    subjects
  };
};

exports.mergeFacultySubjectHistory = (summary, histories, uploadedSubjects, studentId, studentRollNo) => {
  const uploadedByCode = new Map(uploadedSubjects.map(subject => [normalizeCode(subject.code), subject]));
  const enrollment = normalizeEnrollment(studentRollNo);
  const classCountsByCode = new Map();
  for (const subject of summary.subjects) {
    classCountsByCode.set(normalizeCode(subject.code), subject.present + subject.absent + subject.excused);
  }
  const totalsByCode = new Map();
  const recent = [];

  for (const history of histories) {
    const key = normalizeCode(history.code);
    const subject = uploadedByCode.get(key);
    if (!subject) continue;

    classCountsByCode.set(key, (classCountsByCode.get(key) || 0) + 1);
    const present = (history.students || []).some(student =>
      String(student.id) === String(studentId)
      || (enrollment && normalizeEnrollment(student.rollNo) === enrollment)
    );
    const totals = totalsByCode.get(key) || { present: 0, absent: 0 };
    totals[present ? 'present' : 'absent'] += 1;
    totalsByCode.set(key, totals);
    recent.push({
      date: new Date(`${history.date}T00:00:00Z`),
      status: present ? 'present' : 'absent',
      lectureNo: history.lectureNo,
      subject: { code: subject.code, name: subject.name || '-' },
      session: null
    });
  }

  for (const subject of uploadedSubjects) {
    subject.totalClasses = classCountsByCode.get(normalizeCode(subject.code)) || 0;
  }

  const subjectsByCode = new Map(summary.subjects.map(subject => [normalizeCode(subject.code), subject]));
  for (const [key, totals] of totalsByCode) {
    let subject = subjectsByCode.get(key);
    if (!subject) {
      const uploaded = uploadedByCode.get(key);
      subject = {
        id: uploaded.code,
        code: uploaded.code,
        name: uploaded.name || '-',
        ...(uploaded.trainingLecture === true ? { trainingLecture: true } : {}),
        present: 0,
        absent: 0,
        excused: 0
      };
      summary.subjects.push(subject);
      subjectsByCode.set(key, subject);
    } else {
      const uploaded = uploadedByCode.get(key);
      if (uploaded?.trainingLecture) subject.trainingLecture = true;
    }

    subject.present += totals.present;
    subject.absent += totals.absent;
    subject.total = subject.present + subject.absent;
    subject.percentage = subject.total
      ? Math.round(subject.present / subject.total * 1000) / 10
      : null;
    subject.low = subject.percentage !== null && subject.percentage < summary.threshold;
    summary.overall.present += totals.present;
    summary.overall.absent += totals.absent;
  }

  for (const subject of uploadedSubjects) {
    const attendance = subjectsByCode.get(normalizeCode(subject.code));
    subject.presentClasses = attendance?.present || 0;
  }

  summary.subjects.sort((a, b) => {
    const aTraining = a.trainingLecture === true || (!a.trainingLecture && /\([tT]\d+\)$/.test(String(a.code || '')));
    const bTraining = b.trainingLecture === true || (!b.trainingLecture && /\([tT]\d+\)$/.test(String(b.code || '')));
    if (aTraining !== bTraining) return aTraining ? 1 : -1;
    return String(a.code || '').localeCompare(String(b.code || ''));
  });

  const totalClasses = summary.overall.present + summary.overall.absent;
  summary.overall.present += summary.otherAttendance || 0;
  summary.overall.total = totalClasses;
  summary.overall.percentage = summary.overall.total
    ? Math.min(100, Math.round(summary.overall.present / summary.overall.total * 1000) / 10)
    : null;
  if (summary.recent) {
    summary.recent = [...summary.recent, ...recent]
      .sort((a, b) => new Date(b.date) - new Date(a.date)
        || (b.session?.period || b.lectureNo || 0) - (a.session?.period || a.lectureNo || 0))
      .slice(0, 6);
  }
};

exports.overallAttendancePercentage = ({
  present = 0,
  absent = 0,
  histories = [],
  uploadedSubjects = [],
  studentId,
  studentRollNo,
  otherAttendance = 0
}) => {
  const summary = {
    threshold: 0,
    overall: { present, absent, total: present + absent, percentage: null },
    otherAttendance,
    subjects: []
  };
  exports.mergeFacultySubjectHistory(summary, histories, uploadedSubjects, studentId, studentRollNo);
  return summary.overall.percentage;
};

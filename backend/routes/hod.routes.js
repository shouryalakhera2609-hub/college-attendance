const r = require('express').Router(), bcrypt = require('bcrypt'), { z } = require('zod'), CR = require('../models/CorrectionRequest'), AR = require('../models/AttendanceRecord'), U = require('../models/User'), S = require('../models/AttendanceSession'), FacultySubjectHistory = require('../models/FacultySubjectHistory'), FA = require('../models/FacultyAssignment');
const { authenticate } = require('../middleware/authenticate'), authorize = require('../middleware/authorize'), validate = require('../middleware/validate'), { ah, fail, zid, oid, audit, pct, sortStudentsByAttendanceSection, sortStudentsByRollNo } = require('../utils/helpers');
const svc = require('../services/attendance.service'), rep = require('../services/report.service');
const { spreadsheetRows, writeSpreadsheetRows } = require('../utils/excel');
const spreadsheetDiff = require('../utils/spreadsheetDiff');
const HodFileUpload = require('../models/HodFileUpload');
const HodFacultyId = require('../models/HodFacultyId');
const FacultyLoginOtp = require('../models/FacultyLoginOtp');
const {
  findFacultyIdUser,
  assertFacultyEmailAvailable,
  synchronizeFacultyIdUser
} = require('../utils/facultyIdUser');
const { backfillHodFileCampuses } = require('../utils/hodFileCampus');
const { uploadedSubjectsFromFiles, uploadedBatchDataFromFiles, branchMatches } = require('../utils/uploadedSubjects');
const {
  studentIdsByBatch,
  hodBatchAttendance,
  batchAttendanceMasterSheet,
  batchSubjectsForMasterSheet,
  batchRosterRowsForMasterSheet,
  batchSubjectAttendanceMasterSheet
} = require('../utils/hodBatchAttendance');
const { normalizeSubmittedBatch, normalizeRosterValue } = require('../utils/studentRoster');
const Section = require('../models/Section');
const Enrollment = require('../models/Enrollment');
const Subject = require('../models/Subject');
const { averageRecentAttendance, averageAttendanceBySection, averageOfSubjectPercentages } = require('../utils/facultyAttendance');
const { getAverageAttendanceByStudent } = require('../services/studentAttendance.service');
const { getStudentAttendanceData } = require('../services/studentDashboardAttendance.service');
const { mergeFacultySubjectHistory, studentDashboardReportData } = require('../utils/studentAttendance');
const { campusForHod, assignedFacultyIdsForDepartment, getHodDepartmentAttendance, departmentOverall: calculateDepartmentOverall } = require('../utils/hodDepartmentAttendance');
const { passwordSchema } = require('../utils/password');
const { getCollegeAttendanceHours, timeToMinutes, currentCollegeMinutes } = require('../utils/collegeAttendanceHours');
const { comparePresentLists, selectSecondAttendanceSession } = require('../utils/bunkComparison');
const { phoneNumberSchema } = require('../utils/phoneNumberSchema');
const StudentForm = require('../models/StudentForm');
r.use(authenticate, authorize('hod'), (req, res, next) => req.user.department ? next() : res.status(403).json({ success: false, message: 'No department assigned' }));
const fileAccessFilter = (user, campus, id) => ({
  ...(id ? { _id: oid(id) } : {}),
  ...(campus ? { campus } : { department: user.department })
});
const sectionCsvKinds = ['department-csv', 'training-csv'];
const departmentScopedFileKinds = ['student-list', 'subject-list', ...sectionCsvKinds];
const scopedFileAccessFilter = (user, campus, id) => ({
  ...fileAccessFilter(user, campus, id),
  $or: [
    { kind: { $nin: departmentScopedFileKinds } },
    { kind: { $in: departmentScopedFileKinds }, department: user.department }
  ]
});
r.get('/bunk', ah(async (req, res) => {
  const campus = await campusForHod(req.user);
  if (!campus) throw fail(400, 'Sign in with a selected college to view the bunk list.');
  const hours = await getCollegeAttendanceHours(campus);
  if (!hours.configured || !hours.lunchStart || !hours.lunchEnd) {
    throw fail(409, 'College opening, closing, and lunch timings are not fully configured.');
  }

  const date = String(req.query.date || new Date().toISOString().slice(0, 10));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail(400, 'Enter a valid date.');
  const start = new Date(date + 'T00:00:00.000Z');
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  if (Number.isNaN(start.getTime())) throw fail(400, 'Enter a valid date.');

  const sectionFilter = { department: req.user.department, campus };
  const sections = await Section.find(sectionFilter).select('name').sort({ name: 1 }).lean();
  const sectionIds = sections.map(section => section._id);
  const sessions = await S.find({
    section: { $in: sectionIds },
    date: { $gte: start, $lt: end },
    status: 'submitted'
  }).select('_id section period submittedAt createdAt').lean();

  const opening = timeToMinutes(hours.openTime);
  const lunchStart = timeToMinutes(hours.lunchStart);
  const lunchEnd = timeToMinutes(hours.lunchEnd);
  const closing = timeToMinutes(hours.closeTime);
  const morningSessionsBySection = new Map(sections.map(section => [String(section._id), []]));
  const afternoonSessionsBySection = new Map(sections.map(section => [String(section._id), []]));
  const selectedMorningSessionBySection = new Map();
  const selectedAfternoonSessionBySection = new Map();
  const morningBySection = new Map(sections.map(section => [String(section._id), new Set()]));
  const afternoonBySection = new Map(sections.map(section => [String(section._id), new Set()]));

  for (const session of sessions) {
    const submitted = session.submittedAt || session.createdAt;
    if (!submitted) continue;
    const minute = currentCollegeMinutes(new Date(submitted));
    const sectionId = String(session.section);
    if (minute >= opening && minute < lunchStart) {
      morningSessionsBySection.get(sectionId)?.push(session);
    } else if (minute >= lunchEnd && minute < closing) {
      afternoonSessionsBySection.get(sectionId)?.push(session);
    }
  }

  for (const section of sections) {
    const sectionId = String(section._id);
    const morningSession = selectSecondAttendanceSession(morningSessionsBySection.get(sectionId) || []);
    const afternoonSession = selectSecondAttendanceSession(afternoonSessionsBySection.get(sectionId) || []);
    if (morningSession) selectedMorningSessionBySection.set(sectionId, morningSession);
    if (afternoonSession) selectedAfternoonSessionBySection.set(sectionId, afternoonSession);
  }

  const morningSessionIds = [...selectedMorningSessionBySection.values()].map(session => session._id);
  const afternoonSessionIds = [...selectedAfternoonSessionBySection.values()].map(session => session._id);
  const [morningRecords, afternoonRecords] = await Promise.all([
    morningSessionIds.length ? AR.find({ session: { $in: morningSessionIds }, status: 'present' }).select('session student').lean() : [],
    afternoonSessionIds.length ? AR.find({ session: { $in: afternoonSessionIds }, status: 'present' }).select('session student').lean() : []
  ]);
  const sessionSection = new Map(sessions.map(session => [String(session._id), String(session.section)]));

  for (const record of morningRecords) {
    const sectionId = sessionSection.get(String(record.session));
    if (sectionId) morningBySection.get(sectionId)?.add(String(record.student));
  }
  for (const record of afternoonRecords) {
    const sectionId = sessionSection.get(String(record.session));
    if (sectionId) afternoonBySection.get(sectionId)?.add(String(record.student));
  }

  const bunkIds = new Set();
  for (const section of sections) {
    const sectionId = String(section._id);
    for (const studentId of comparePresentLists(
      [...(morningBySection.get(sectionId) || [])],
      [...(afternoonBySection.get(sectionId) || [])]
    )) bunkIds.add(studentId);
  }

  const students = bunkIds.size
    ? await U.find({ _id: { $in: [...bunkIds] }, role: 'student' }).select('name rollNo instId').lean()
    : [];
  const studentMap = new Map(students.map(student => [String(student._id), {
    id: String(student._id),
    name: student.name || 'Unknown student',
    rollNo: student.rollNo || '',
    instId: student.instId || ''
  }]));
  for (const studentId of bunkIds) {
    if (!studentMap.has(studentId)) {
      studentMap.set(studentId, {
        id: studentId,
        name: 'Unknown student',
        rollNo: '',
        instId: ''
      });
    }
  }

  const data = sections.map(section => {
    const sectionId = String(section._id);
    const morningSession = selectedMorningSessionBySection.get(sectionId);
    const afternoonSession = selectedAfternoonSessionBySection.get(sectionId);
    const bunkStudentIds = comparePresentLists(
      [...(morningBySection.get(sectionId) || [])],
      [...(afternoonBySection.get(sectionId) || [])]
    );
    const bunkStudents = bunkStudentIds.map(id => studentMap.get(id)).filter(Boolean)
      .sort((a, b) => (a.rollNo || '').localeCompare(b.rollNo || '', undefined, { numeric: true }));
    return {
      sectionId,
      className: section.name,
      morningPresentCount: morningBySection.get(sectionId)?.size || 0,
      afternoonPresentCount: afternoonBySection.get(sectionId)?.size || 0,
      bunkCount: bunkStudents.length,
      students: bunkStudents,
      morningPeriod: morningSession?.period || null,
      afternoonPeriod: afternoonSession?.period || null
    };
  });

  res.json({
    success: true,
    data: {
      date,
      campus,
      lunchStart: hours.lunchStart,
      lunchEnd: hours.lunchEnd,
      classes: data
    }
  });
}));
r.get('/dashboard', ah(async (req, res) => {
  const d = req.user.department;
  const campus = await campusForHod(req.user);
  const assignedFacultyIds = await assignedFacultyIdsForDepartment(req.user, campus);
  const sectionFilter = { department: d, ...(campus ? { campus } : {}) };
  const [students, faculty, sum, rows, sections] = await Promise.all([
    U.countDocuments({ role: 'student', department: d, active: true, ...(campus ? { campus } : {}) }),
    U.countDocuments({
      _id: { $in: assignedFacultyIds },
      role: 'faculty',
      department: d,
      active: true
    }),
    svc.summary({ department: d }),
    rep.run(req.user, { low: '1' }),
    Section.find(sectionFilter).select('name branch semester').populate('semester', 'name number').sort({ name: 1 }).lean()
  ]);
  const semesterIds = [...new Set(sections.map(section => String(section.semester?._id)).filter(Boolean))];
  await backfillHodFileCampuses();
  const subjectFiles = await HodFileUpload.find({
    ...(campus ? { campus } : {}),
    kind: { $nin: ['student-list', 'department-csv', 'training-csv'] }
  }).select('fileName content department').populate('department', 'name').sort('-createdAt').limit(100).lean();
  const sectionSubjects = sections.map(section => uploadedSubjectsFromFiles({
    files: subjectFiles,
    branch: section.branch,
    semester: section.semester?.number
  }));
  const catalogSubjects = semesterIds.length
    ? await Subject.find({ department: d, semester: { $in: semesterIds } })
      .select('code name semester')
      .populate('semester', 'name number')
      .sort({ code: 1 })
      .lean()
    : [];
  const semesterNames = new Map(sections.map(section => [section.semester?.number, section.semester?.name || '']));
  const subjectByKey = new Map();
  const subjectKey = (code, semester) => `${String(code || '').replace(/[^a-z0-9]/gi, '').toLowerCase()}:${semester}`;
  const addSubject = (subject, semesterNumber, semesterName, section) => {
    const key = subjectKey(subject.code, semesterNumber);
    if (!subject.code || !Number.isFinite(semesterNumber)) return;
    const existing = subjectByKey.get(key);
    if (existing) {
      if (!existing.name && subject.name) existing.name = subject.name;
      if (section && !existing.sections.some(item => String(item._id) === String(section._id))) existing.sections.push(section);
      return;
    }
    subjectByKey.set(key, {
      code: subject.code,
      name: subject.name || '',
      semester: semesterName || semesterNames.get(semesterNumber) || `Semester ${semesterNumber}`,
      semesterNumber,
      sections: section ? [section] : []
    });
  };
  for (const subject of catalogSubjects) {
    addSubject(subject, subject.semester?.number, subject.semester?.name);
  }
  for (const [index, subjectsForSection] of sectionSubjects.entries()) {
    for (const subject of subjectsForSection) {
      addSubject(subject, subject.semester, semesterNames.get(subject.semester), sections[index]);
    }
  }
  for (const subject of subjectByKey.values()) {
    if (!subject.sections.length) {
      subject.sections = sections.filter(section => section.semester?.number === subject.semesterNumber);
    }
  }
  const uploadedSubjectCodes = [...new Set(sectionSubjects.flat().map(subject => subject.code))];
  const subjectCodes = [...new Set([
    ...sectionSubjects.flat().map(subject => subject.code),
    ...catalogSubjects.map(subject => subject.code)
  ])];
  const studentCampuses = ['BIRT', 'BIRTS'].includes(campus) ? ['BIRT', 'BIRTS'] : campus ? [campus] : [];
  const { averageRosterStudents, averageHistories, overall: initialDepartmentOverall } = await getHodDepartmentAttendance(req.user, {
    campus,
    assignedFacultyIds,
    sections,
    subjectCodes
  });
  const normalizedCode = code => String(code || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  const historiesByCode = new Map();
  for (const history of averageHistories) {
    const key = normalizedCode(history.code);
    if (!historiesByCode.has(key)) historiesByCode.set(key, []);
    historiesByCode.get(key).push(history);
  }
  const subjects = [...subjectByKey.values()].map(subject => {
    const roster = averageRosterStudents.filter(student => subject.sections.some(section =>
      String(student.semester) === String(section.semester?._id)
      && (!section.branch || branchMatches(section.branch, student.branch))
    ));
    const recentHistory = (historiesByCode.get(normalizedCode(subject.code)) || []).slice(0, 3);
    return {
      code: subject.code,
      name: subject.name,
      semester: subject.semester,
      averagePresent: averageRecentAttendance(recentHistory, roster.length),
      averageByAttendanceSection: averageAttendanceBySection(recentHistory, roster)
    };
  });
  const attendanceBySection = sections.length
    ? await AR.aggregate([
      { $match: { section: { $in: sections.map(section => section._id) } } },
      { $group: { _id: '$section', present: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } }, absent: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } } } }
    ])
    : [];
  const sectionStats = new Map(attendanceBySection.map(item => [String(item._id), item]));
  const historyCampuses = studentCampuses.length ? studentCampuses : campus ? [campus] : [];
  const studentsInDepartment = await U.find({
    role: 'student',
    department: d,
    ...(studentCampuses.length ? { campus: { $in: studentCampuses } } : {}),
    semester: { $in: sections.map(section => section.semester?._id).filter(Boolean) }
  }).select('_id branch semester').lean();
  const attendanceByRoster = studentsInDepartment.length
    ? await AR.aggregate([
      {
        $match: {
          student: { $in: studentsInDepartment.map(student => student._id) },
          semester: { $in: sections.map(section => section.semester?._id).filter(Boolean) },
          section: { $nin: sections.map(section => section._id) }
        }
      },
      {
        $group: {
          _id: { student: '$student', semester: '$semester', status: '$status' },
          count: { $sum: 1 }
        }
      }
    ])
    : [];
  const rosterAttendance = new Map();
  for (const item of attendanceByRoster) {
    const key = `${item._id.student}:${item._id.semester}`;
    if (!rosterAttendance.has(key)) rosterAttendance.set(key, { present: 0, absent: 0 });
    if (item._id.status === 'present' || item._id.status === 'absent') {
      rosterAttendance.get(key)[item._id.status] = item.count;
    }
  }
  const facultyIds = historyCampuses.length
    ? await U.find({ role: { $in: ['faculty', 'hod'] }, campus: { $in: historyCampuses } }).distinct('_id')
    : [];
  const histories = facultyIds.length && uploadedSubjectCodes.length
    ? await FacultySubjectHistory.find({ faculty: { $in: facultyIds }, code: { $in: uploadedSubjectCodes } })
      .select('code students')
      .lean()
    : [];
  const classes = sections.map((section, index) => {
    const rosterIds = new Set(studentsInDepartment
      .filter(student => String(student.semester) === String(section.semester?._id)
        && (!section.branch || String(student.branch || '').trim().toLowerCase() === section.branch.trim().toLowerCase()))
      .map(student => String(student._id)));
    const directStats = sectionStats.get(String(section._id));
    const stats = { present: directStats?.present || 0, absent: directStats?.absent || 0 };
    for (const studentId of rosterIds) {
      const attendance = rosterAttendance.get(`${studentId}:${section.semester?._id}`);
      stats.present += attendance?.present || 0;
      stats.absent += attendance?.absent || 0;
    }
    if (rosterIds.size) {
      const codes = new Set(sectionSubjects[index].map(subject => normalizedCode(subject.code)));
      for (const history of histories) {
        if (!codes.has(normalizedCode(history.code))) continue;
        const present = (history.students || []).filter(student => rosterIds.has(String(student.id))).length;
        stats.present += present;
        stats.absent += Math.max(0, rosterIds.size - present);
      }
    }
    return {
      id: section._id,
      name: section.name,
      branch: section.branch || '',
      semester: section.semester?.name || '',
      percentage: pct(stats.present, stats.absent)
    };
  });
  const uploadedBatchFiles = await HodFileUpload.find({
    ...(campus ? { campus } : {}),
    department: d,
    kind: { $in: ['student-list', 'department-csv', 'training-csv'] }
  }).select('kind fileName content').lean();
  const batchData = uploadedBatchDataFromFiles({
    files: uploadedBatchFiles.filter(file => ['department-csv', 'training-csv'].includes(file.kind))
  });
  const batchStudents = batchData.batches.length
    ? await U.find({
      role: 'student',
      department: d,
      active: true,
      ...(campus ? { campus } : {})
    }).select('_id name rollNo instId studentBatches').lean()
    : [];
  const studentsByBatch = studentIdsByBatch({
    batches: batchData.batches,
    students: batchStudents,
    rosterFiles: uploadedBatchFiles.filter(file => file.kind === 'student-list')
  });
  const batchCodes = [...new Set(batchData.subjects.map(subject => subject.code))];
  const batchCodePatterns = batchCodes.map(code =>
    new RegExp(`^${String(code).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
  );
  const batchHistories = batchCodes.length && assignedFacultyIds.length
    ? await FacultySubjectHistory.find({
      faculty: { $in: assignedFacultyIds },
      code: { $in: batchCodePatterns }
    }).select('code date createdAt students').sort({ date: -1, createdAt: -1 }).lean()
    : [];
  const batchAttendance = hodBatchAttendance({
    batchData,
    studentsByBatch,
    histories: batchHistories,
    students: batchStudents
  });
  let departmentOverall = initialDepartmentOverall;
  const batchStudentIds = new Set([...studentsByBatch.values()].flatMap(ids => [...ids]));
  if (batchHistories.length && batchStudentIds.size) {
    const departmentRoster = new Map(averageRosterStudents.map(student => [String(student._id), student]));
    for (const student of batchStudents) {
      if (batchStudentIds.has(String(student._id)) && !departmentRoster.has(String(student._id))) {
        departmentRoster.set(String(student._id), student);
      }
    }
    const departmentHistories = new Map([...averageHistories, ...batchHistories]
      .map(history => [String(history._id), history]));
    const recentDepartmentHistories = [...departmentHistories.values()]
      .sort((left, right) => String(right.date).localeCompare(String(left.date))
        || new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
    departmentOverall = calculateDepartmentOverall([...departmentRoster.values()], recentDepartmentHistories);
  }
  res.json({ success: true, data: { students, faculty, threshold: sum.threshold, overall: departmentOverall, subjects, classes, batches: batchAttendance.batches, batchSubjects: batchAttendance.subjects, lowStudents: new Set(rows.rows.map(x => x.rollNo)).size } });
}));
function hodDateRange(fromValue, toValue, required = false) {
  const fromDate = typeof fromValue === 'string' ? fromValue.trim() : '';
  const toDate = typeof toValue === 'string' ? toValue.trim() : '';
  if (!fromDate && !toDate && !required) return null;
  const isValidDate = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  if (!isValidDate(fromDate) || !isValidDate(toDate)) {
    throw fail(400, 'Enter valid From and To dates.');
  }
  if (fromDate > toDate) throw fail(400, 'From date must be on or before To date.');
  return { fromDate, toDate };
}
r.get('/batches/attendance', ah(async (req, res) => {
  const dateRange = hodDateRange(req.query.fromDate, req.query.toDate, true);
  const attendance = await loadBatchAttendanceForDateRange(req.user, dateRange);
  res.json({ success: true, data: attendance });
}));
r.get('/batches/:batch/master-sheet', ah(async (req, res) => {
  const dateRange = hodDateRange(req.query.fromDate, req.query.toDate);
  const context = await loadBatchMasterSheetContext(req.user, req.params.batch, dateRange);
  res.json({
    success: true,
    data: batchAttendanceMasterSheet({
      batch: context.batch,
      batchData: context.batchData,
      students: context.students,
      rosterFiles: context.rosterFiles,
      histories: context.histories
    })
  });
}));
r.get('/batches/:batch/subjects/:subjectCode/master-sheet', ah(async (req, res) => {
  const dateRange = hodDateRange(req.query.fromDate, req.query.toDate);
  const context = await loadBatchMasterSheetContext(req.user, req.params.batch, dateRange);
  const data = batchSubjectAttendanceMasterSheet({
    batch: context.batch,
    subjectCode: req.params.subjectCode,
    batchData: context.batchData,
    students: context.students,
    rosterFiles: context.rosterFiles,
    histories: context.histories
  });
  if (!data) throw fail(404, 'Subject not found in this batch.');
  res.json({ success: true, data });
}));
r.put('/batches/:batch/subjects/:subjectCode/attendance', validate(z.object({
  classes: z.array(z.object({
    historyId: zid,
    records: z.array(z.object({
      studentId: zid,
      present: z.boolean()
    }).strict()).max(5000)
  }).strict()).min(1).max(1000)
}).strict()), ah(async (req, res) => {
  const dateRange = hodDateRange(req.query.fromDate, req.query.toDate);
  const context = await loadBatchMasterSheetContext(req.user, req.params.batch, dateRange);
  const subject = batchSubjectsForMasterSheet({ batch: context.batch, batchData: context.batchData })
    .find(item => normalizeSubjectCode(item.code) === normalizeSubjectCode(req.params.subjectCode));
  if (!subject) throw fail(404, 'Subject not found in this batch.');
  const roster = batchRosterRowsForMasterSheet({
    batch: context.batch,
    students: context.students,
    rosterFiles: context.rosterFiles
  });
  const rosterIds = new Set(roster.filter(student => student.id).map(student => student.id));
  const studentsById = new Map(context.students.map(student => [String(student._id), student]));
  const historyIds = new Set();
  const pendingUpdates = [];

  for (const entry of req.body.classes) {
    if (historyIds.has(entry.historyId)) throw fail(422, 'Each class can only be updated once.');
    historyIds.add(entry.historyId);
    const sourceHistory = context.histories.find(history => String(history._id) === entry.historyId);
    if (!sourceHistory || normalizeSubjectCode(sourceHistory.code) !== normalizeSubjectCode(subject.code)) {
      throw fail(404, 'Attendance class not found for this subject.');
    }
    const recordsByStudent = new Map();
    for (const record of entry.records) {
      if (recordsByStudent.has(record.studentId)) throw fail(422, 'Each student can only be updated once per class.');
      if (!rosterIds.has(record.studentId)) throw fail(422, 'Selected students must be from this subject batch roster.');
      recordsByStudent.set(record.studentId, record.present);
    }
    pendingUpdates.push({ sourceHistory, recordsByStudent });
  }
  const updates = [];
  for (const { sourceHistory, recordsByStudent } of pendingUpdates) {
    const history = await FacultySubjectHistory.findOne({
      _id: sourceHistory._id,
      faculty: sourceHistory.faculty
    });
    if (!history) throw fail(404, 'Attendance class no longer exists.');
    const attendees = new Map((history.students || []).map(student => [String(student.id), student]));
    for (const [studentId, present] of recordsByStudent) {
      const student = studentsById.get(studentId);
      if (!student) throw fail(422, 'Selected student is no longer active in this subject batch roster.');
      const enrollmentNo = normalizeRosterValue(student.rollNo || student.instId);
      for (const [attendeeId, attendee] of attendees) {
        if (attendeeId === studentId
          || (enrollmentNo && normalizeRosterValue(attendee.rollNo) === enrollmentNo)) {
          attendees.delete(attendeeId);
        }
      }
      if (!present) continue;
      attendees.set(studentId, {
        id: studentId,
        name: student.name,
        rollNo: student.rollNo || student.instId || '',
        attendanceSection: student.attendanceSection
      });
    }
    const before = (history.students || []).map(student => String(student.id));
    history.students = [...attendees.values()];
    updates.push({ history, before, after: [...attendees.keys()] });
  }
  for (const { history, before, after } of updates) {
    await history.save();
    audit(req, 'attendance.corrected', 'FacultySubjectHistory', history._id, before, after);
  }
  res.json({ success: true, data: { updatedClasses: updates.length } });
}));
function normalizeSubjectCode(code) {
  return String(code || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
}
async function loadBatchAttendanceForDateRange(user, dateRange) {
  const campus = await campusForHod(user);
  await backfillHodFileCampuses();
  const files = await HodFileUpload.find({
    ...(campus ? { campus } : {}),
    department: user.department,
    kind: { $in: ['student-list', 'department-csv', 'training-csv'] }
  }).select('kind fileName content department').lean();
  const batchData = uploadedBatchDataFromFiles({
    files: files.filter(file => ['department-csv', 'training-csv'].includes(file.kind))
  });
  if (!batchData.batches.length) return { batches: [], subjects: [] };
  const students = await U.find({
    role: 'student',
    department: user.department,
    active: true,
    ...(campus ? { campus } : {})
  }).select('_id name rollNo instId studentBatches').lean();
  const studentsByBatch = studentIdsByBatch({
    batches: batchData.batches,
    students,
    rosterFiles: files.filter(file => file.kind === 'student-list')
  });
  const codes = [...new Set(batchData.subjects.map(subject => subject.code))];
  const patterns = codes.map(code =>
    new RegExp(`^${String(code).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
  );
  const facultyIds = await assignedFacultyIdsForDepartment(user, campus);
  const histories = facultyIds.length && patterns.length
    ? await FacultySubjectHistory.find({
      faculty: { $in: facultyIds },
      code: { $in: patterns },
      date: { $gte: dateRange.fromDate, $lte: dateRange.toDate }
    }).select('code date createdAt students').sort({ date: -1, createdAt: -1 }).lean()
    : [];
  return hodBatchAttendance({
    batchData,
    studentsByBatch,
    students,
    histories,
    includeAllHistories: true
  });
}
async function loadBatchMasterSheetContext(user, requestedBatch, dateRange) {
  const campus = await campusForHod(user);
  const batch = normalizeSubmittedBatch(requestedBatch);
  if (!batch) throw fail(400, 'Select a valid batch.');
  await backfillHodFileCampuses();
  const files = await HodFileUpload.find({
    ...(campus ? { campus } : {}),
    department: user.department,
    kind: { $in: ['student-list', 'department-csv', 'training-csv'] }
  }).select('kind fileName content department').lean();
  const batchData = uploadedBatchDataFromFiles({
    files: files.filter(file => ['department-csv', 'training-csv'].includes(file.kind))
  });
  if (!batchData.batches.includes(batch)) throw fail(404, 'Batch not found in your department uploads.');
  const batchSubjects = batchSubjectsForMasterSheet({ batch, batchData });
  const codes = [...new Set(batchSubjects.map(subject => subject.code))];
  const patterns = codes.map(code =>
    new RegExp(`^${String(code).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
  );
  const [students, facultyIds] = await Promise.all([
    U.find({
      role: 'student',
      department: user.department,
      active: true,
      ...(campus ? { campus } : {})
    }).select('_id name rollNo instId studentBatches attendanceSection').lean(),
    assignedFacultyIdsForDepartment(user, campus)
  ]);
  const histories = facultyIds.length && patterns.length
    ? await FacultySubjectHistory.find({
      faculty: { $in: facultyIds },
      code: { $in: patterns },
      ...(dateRange ? { date: { $gte: dateRange.fromDate, $lte: dateRange.toDate } } : {})
    }).select('_id faculty code date lectureNo createdAt updatedAt students').sort({ date: -1, createdAt: -1 }).lean()
    : [];
  return {
    batch,
    batchData,
    students,
    rosterFiles: files.filter(file => file.kind === 'student-list'),
    facultyIds,
    histories
  };
}
r.get('/classes/:sectionId/students', ah(async (req, res) => {
  const campus = await campusForHod(req.user);
  if (!campus) throw fail(400, 'Could not determine your college to view this class roster.');
  const section = await Section.findOne({
    _id: oid(req.params.sectionId),
    department: req.user.department,
    campus
  }).select('name semester branch campus').populate('semester', 'name number').lean();
  if (!section) throw fail(404, 'Class not found in your department and college.');
  const groupedByAttendanceSection = ['BIRT', 'BIRTS'].includes(section.campus);
  const studentCampuses = groupedByAttendanceSection ? ['BIRT', 'BIRTS'] : [section.campus];
  const enrollments = await Enrollment.find({ section: section._id })
    .select('student')
    .populate({
      path: 'student',
      match: {
        role: 'student',
        department: req.user.department,
        active: true,
        campus: { $in: studentCampuses },
        ...(groupedByAttendanceSection ? { attendanceSection: { $in: ['Birt', 'Birts'] } } : {})
      },
      select: 'name rollNo attendanceSection'
    })
    .lean();
  const seenStudents = new Set();
  const roster = enrollments
    .map(enrollment => enrollment.student)
    .filter(student => {
      if (!student || seenStudents.has(String(student._id))) return false;
      seenStudents.add(String(student._id));
      return true;
    })
    .map(student => ({
      id: String(student._id),
      name: student.name,
      rollNo: student.rollNo || '',
      ...(groupedByAttendanceSection ? { attendanceSection: student.attendanceSection } : {})
    }));
  await backfillHodFileCampuses();
  const [subjectFiles, catalogSubjects] = await Promise.all([
    HodFileUpload.find({ ...(campus ? { campus } : {}), kind: { $nin: ['student-list', 'department-csv', 'training-csv'] } })
      .select('fileName content department')
      .populate('department', 'name')
      .sort('-createdAt')
      .limit(100)
      .lean(),
    Subject.find({ department: req.user.department, semester: section.semester?._id })
      .select('code name')
      .lean()
  ]);
  const classSubjects = uploadedSubjectsFromFiles({
    files: subjectFiles,
    branch: section.branch,
    semester: section.semester?.number
  });
  const subjectsByCode = new Map();
  const normalizedSubjectCode = code => String(code || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  for (const subject of [...classSubjects, ...catalogSubjects]) {
    const key = normalizedSubjectCode(subject.code);
    if (!key) continue;
    const current = subjectsByCode.get(key);
    if (!current) subjectsByCode.set(key, {
      code: subject.code,
      name: subject.name || '',
      ...(subject.trainingLecture ? { trainingLecture: true } : {}),
      subjectIds: subject._id ? [subject._id] : []
    });
    else {
      if (!current.name && subject.name) current.name = subject.name;
      if (subject.trainingLecture) current.trainingLecture = true;
      if (subject._id && !current.subjectIds.some(id => String(id) === String(subject._id))) current.subjectIds.push(subject._id);
    }
  }
  const subjectList = [...subjectsByCode.entries()];
  const subjectIds = [...new Set(subjectList.flatMap(([, subject]) => subject.subjectIds.map(id => String(id))))].map(oid);
  const historyFacultyIds = await U.find({ role: { $in: ['faculty', 'hod'] }, campus: section.campus }).distinct('_id');
  const [recordCounts, recordAttendanceCounts, facultyHistoryData, threshold] = await Promise.all([
    subjectIds.length && roster.length
      ? AR.aggregate([
          { $match: { subject: { $in: subjectIds }, student: { $in: roster.map(student => oid(student.id)) } } },
          { $group: { _id: { subject: '$subject', session: '$session' } } },
          { $group: { _id: '$_id.subject', total: { $sum: 1 } } }
        ])
      : [],
    subjectIds.length && roster.length
      ? AR.aggregate([
          { $match: { subject: { $in: subjectIds }, student: { $in: roster.map(student => oid(student.id)) }, status: { $in: ['present', 'absent'] } } },
          { $group: { _id: { subject: '$subject', student: '$student', status: '$status' }, total: { $sum: 1 } } }
        ])
      : [],
    historyFacultyIds.length && subjectList.length
      ? FacultySubjectHistory.aggregate([
          { $match: { faculty: { $in: historyFacultyIds }, code: { $in: subjectList.map(([, subject]) => subject.code) } } },
          { $facet: {
            totals: [{ $group: { _id: '$code', total: { $sum: 1 } } }],
            attended: [
              { $unwind: '$students' },
              { $match: { 'students.id': { $in: roster.map(student => student.id) } } },
              { $group: { _id: { code: '$code', student: '$students.id' }, total: { $sum: 1 } } }
            ]
          } }
        ])
      : [{ totals: [], attended: [] }],
    svc.threshold()
  ]);
  const normalizedRecordCounts = new Map(recordCounts.map(item => [String(item._id), item.total]));
  const normalizedHistoryCounts = new Map(facultyHistoryData[0].totals.map(item => [normalizedSubjectCode(item._id), item.total]));
  const subjectCodeById = new Map(subjectList.flatMap(([key, subject]) => subject.subjectIds.map(id => [String(id), key])));
  const attendedByStudentCode = new Map();
  const historyAttendedByStudentCode = new Map();
  const absentByStudentCode = new Map();
  const addAttendedCount = (studentId, code, count) => {
    const key = `${studentId}:${code}`;
    attendedByStudentCode.set(key, (attendedByStudentCode.get(key) || 0) + count);
  };
  const addAbsentCount = (studentId, code, count) => {
    const key = `${studentId}:${code}`;
    absentByStudentCode.set(key, (absentByStudentCode.get(key) || 0) + count);
  };
  for (const item of recordAttendanceCounts) {
    const code = subjectCodeById.get(String(item._id.subject));
    if (code) {
      if (item._id.status === 'present') addAttendedCount(String(item._id.student), code, item.total);
      else if (item._id.status === 'absent') addAbsentCount(String(item._id.student), code, item.total);
    }
  }
  for (const item of facultyHistoryData[0].attended) {
    const code = normalizedSubjectCode(item._id.code);
    const key = `${item._id.student}:${code}`;
    historyAttendedByStudentCode.set(key, (historyAttendedByStudentCode.get(key) || 0) + item.total);
    addAttendedCount(item._id.student, code, item.total);
  }
  for (const student of roster) {
    const counts = Object.fromEntries(subjectList.map(([code]) => [
      code,
      attendedByStudentCode.get(`${student.id}:${code}`) || 0
    ]));
    const absentCounts = Object.fromEntries(subjectList.map(([code]) => [
      code,
      (absentByStudentCode.get(`${student.id}:${code}`) || 0)
        + Math.max(0, (normalizedHistoryCounts.get(code) || 0) - (historyAttendedByStudentCode.get(`${student.id}:${code}`) || 0))
    ]));
    student.attendedBySubject = counts;
    student.absentBySubject = absentCounts;
    student.totalAttended = Object.values(counts).reduce((total, count) => total + count, 0);
    student.averageAttendance = (() => {
      const totalAbsent = Object.values(absentCounts).reduce((total, count) => total + count, 0);
      const totalEligible = student.totalAttended + totalAbsent;
      return totalEligible ? Math.round(student.totalAttended / totalEligible * 1000) / 10 : null;
    })();
  }
  const totalByCode = new Map();
  for (const [key, subject] of subjectList) {
    const records = subject.subjectIds.reduce((total, id) => total + (normalizedRecordCounts.get(String(id)) || 0), 0);
    const histories = normalizedHistoryCounts.get(key) || 0;
    subject.totalClasses = records + histories;
    totalByCode.set(key, subject.totalClasses);
  }
  res.json({
    success: true,
    data: {
      students: groupedByAttendanceSection ? sortStudentsByAttendanceSection(roster) : sortStudentsByRollNo(roster),
      groupedByAttendanceSection,
      section: {
        name: section.name,
        branch: section.branch || '',
        semester: section.semester?.name || ''
      },
      subjects: subjectList.map(([, subject]) => ({
        code: subject.code,
        name: subject.name,
        ...(subject.trainingLecture ? { trainingLecture: true } : {}),
        totalClasses: subject.totalClasses
      })).sort((left, right) => left.code.localeCompare(right.code)),
      totalClasses: [...totalByCode.values()].reduce((total, count) => total + count, 0),
      threshold
    }
  });
}));
r.get('/students', ah(async (req, res) => {
  const campus = await campusForHod(req.user);
  if (!campus) return res.json({ success: true, data: [] });
  const students = await U.find({ role: 'student', department: req.user.department, campus })
    .select('name email rosterBased instId rollNo branch active createdAt semester studentBatches')
    .populate('department', 'name')
    .populate('semester', 'number')
    .sort('name')
    .limit(1000)
    .lean();
  const [averages, enrollments] = await Promise.all([
    getAverageAttendanceByStudent(students, campus),
    students.length
      ? Enrollment.find({ student: { $in: students.map(student => student._id) } })
        .select('student section')
        .sort({ createdAt: -1 })
        .lean()
      : []
  ]);
  const sections = enrollments.length
    ? await Section.find({
        _id: { $in: enrollments.map(enrollment => enrollment.section) },
        department: req.user.department,
        campus
      }).select('_id').lean()
    : [];
  const allowedSections = new Set(sections.map(section => String(section._id)));
  const sectionByStudent = new Map();
  for (const enrollment of enrollments) {
    const studentId = String(enrollment.student);
    const sectionId = String(enrollment.section);
    if (!sectionByStudent.has(studentId) && allowedSections.has(sectionId)) {
      sectionByStudent.set(studentId, sectionId);
    }
  }
  res.json({
    success: true,
    data: students.map(student => ({
      ...student,
      email: student.rosterBased ? '' : student.email,
      sectionId: sectionByStudent.get(String(student._id)) || null,
      averageAttendance: averages.get(String(student._id))
    }))
  });
}));
r.get('/students/:id/attendance', ah(async (req, res) => {
  const campus = await campusForHod(req.user);
  if (!campus) throw fail(400, 'Could not determine your college to view this student attendance.');
  const student = await U.findOne({
    _id: oid(req.params.id),
    role: 'student',
    department: req.user.department,
    campus
  }).select('_id name rollNo instId campus department semester branch studentBatches').lean();
  if (!student) throw fail(404, 'Student not found in your department and college.');
  const { summary, uploadedSubjects, histories } = await getStudentAttendanceData(student);
  summary.recent = await AR.find({ student: student._id }).sort('-date').limit(6)
    .populate('subject', 'code name')
    .populate('session', 'period')
    .select('date status subject session');
  mergeFacultySubjectHistory(summary, histories, uploadedSubjects, student._id, student.rollNo || student.instId);
  const report = studentDashboardReportData(summary, uploadedSubjects, student);
  res.json({ success: true, data: { ...report, threshold: summary.threshold } });
}));
r.get('/faculty-ids', ah(async (req, res) => {
  const campus = await campusForHod(req.user);
  if (!campus) throw fail(400, 'Could not determine your college to view faculty IDs.');
  const rows = await HodFacultyId.find({
    campus,
    department: req.user.department
  }).select('name email mobile +pinHash').sort('name').lean();
  res.json({
    success: true,
    data: rows.map(row => ({
      id: String(row._id),
      name: row.name,
      email: row.email || '',
      mobile: row.mobile || '',
      hasPin: Boolean(row.pinHash)
    }))
  });
}));
r.post('/faculty-ids', validate(z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(254),
  mobile: phoneNumberSchema,
  pin: z.string().trim().min(4, 'PIN must be at least four characters').max(64, 'PIN cannot exceed 64 characters')
}).strict()), ah(async (req, res) => {
  const campus = await campusForHod(req.user);
  if (!campus) throw fail(400, 'Could not determine your college to add faculty IDs.');
  const pinHash = await bcrypt.hash(req.body.pin, 12);
  if (await HodFacultyId.exists({
    campus,
    department: req.user.department,
    email: req.body.email
  })) throw fail(409, 'This email is already saved in your department.');
  if (await HodFacultyId.exists({
    campus,
    department: req.user.department,
    mobile: req.body.mobile
  })) throw fail(409, 'This mobile number is already saved in your department.');
  try {
    const row = await HodFacultyId.create({
      campus,
      department: req.user.department,
      name: req.body.name,
      email: req.body.email,
      mobile: req.body.mobile,
      pinHash
    });
    audit(req, 'hod.faculty-id.create', 'HodFacultyId', row._id, null, {
      name: row.name,
      email: row.email,
      mobile: row.mobile,
      campus,
      department: String(req.user.department)
    });
    res.status(201).json({ success: true, data: { id: String(row._id), name: row.name, email: row.email, mobile: row.mobile } });
  } catch (error) {
    if (error.code === 11000) {
      throw fail(409, error.keyPattern?.mobile || error.keyValue?.mobile
        ? 'This mobile number is already saved in your department.'
        : 'This email is already saved in your department.');
    }
    throw error;
  }
}));
r.patch('/faculty-ids/:id', validate(z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(254),
  mobile: phoneNumberSchema,
  pin: z.string().trim().min(4, 'PIN must be at least four characters').max(64, 'PIN cannot exceed 64 characters').optional()
}).strict()), ah(async (req, res) => {
  const campus = await campusForHod(req.user);
  if (!campus) throw fail(400, 'Could not determine your college to edit faculty IDs.');
  const pinHash = req.body.pin ? await bcrypt.hash(req.body.pin, 12) : null;
  const row = await HodFacultyId.findOne({
    _id: oid(req.params.id),
    campus,
    department: req.user.department
  }).select('+pinHash');
  if (!row) throw fail(404, 'Faculty ID not found in your department.');
  if (!row.pinHash && !pinHash) throw fail(400, 'Set a login PIN for this faculty ID.');
  const linkedFaculty = await findFacultyIdUser(row, {
    campus,
    department: req.user.department
  });
  await assertFacultyEmailAvailable(req.body.email, linkedFaculty?._id, {
    campus,
    department: req.user.department
  });
  if (linkedFaculty && await HodFacultyId.exists({
    _id: { $ne: row._id },
    facultyUser: linkedFaculty._id
  })) throw fail(409, 'This faculty account is already linked to another faculty ID.');
  if (await HodFacultyId.exists({
    _id: { $ne: row._id },
    campus,
    department: req.user.department,
    email: req.body.email
  })) throw fail(409, 'This email is already saved in your department.');
  if (await HodFacultyId.exists({
    _id: { $ne: row._id },
    campus,
    department: req.user.department,
    mobile: req.body.mobile
  })) throw fail(409, 'This mobile number is already saved in your department.');
  const before = { name: row.name, email: row.email, mobile: row.mobile };
  row.name = req.body.name;
  row.email = req.body.email;
  row.mobile = req.body.mobile;
  row.facultyUser = linkedFaculty?._id;
  if (pinHash) {
    row.pinHash = pinHash;
    row.pinFailedAttempts = 0;
    row.pinLockedUntil = undefined;
  }
  try {
    await row.save();
  } catch (error) {
    if (error.code === 11000) {
      if (error.keyPattern?.facultyUser || error.keyValue?.facultyUser) {
        throw fail(409, 'This faculty account is already linked to another faculty ID.');
      }
      throw fail(409, error.keyPattern?.mobile || error.keyValue?.mobile
        ? 'This mobile number is already saved in your department.'
        : 'This email is already saved in your department.');
    }
    throw error;
  }
  if (linkedFaculty) {
    await synchronizeFacultyIdUser(linkedFaculty, row, { forceTokenVersion: Boolean(pinHash) });
  }
  if (before.email !== row.email) await FacultyLoginOtp.deleteOne({ facultyId: row._id });
  await audit(req, 'hod.faculty-id.update', 'HodFacultyId', row._id, before, {
    name: row.name,
    email: row.email,
    mobile: row.mobile,
    campus,
    department: String(req.user.department)
  });
  res.json({ success: true, data: { id: String(row._id), name: row.name, email: row.email, mobile: row.mobile } });
}));
r.delete('/faculty-ids/:id', ah(async (req, res) => {
  const campus = await campusForHod(req.user);
  if (!campus) throw fail(400, 'Could not determine your college to delete faculty IDs.');
  const row = await HodFacultyId.findOneAndDelete({
    _id: oid(req.params.id),
    campus,
    department: req.user.department
  });
  if (!row) throw fail(404, 'Faculty ID not found in your department.');
  audit(req, 'hod.faculty-id.delete', 'HodFacultyId', row._id, {
    name: row.name,
    email: row.email,
    mobile: row.mobile,
    campus,
    department: String(req.user.department)
  }, null);
  res.json({ success: true, data: { deleted: true } });
}));
r.get('/faculty', ah(async (req, res) => {
  const campus = await campusForHod(req.user);
  if (!campus) return res.json({ success: true, data: [] });
  const assignedFacultyIds = await assignedFacultyIdsForDepartment(req.user, campus);
  const faculty = await U.find({
    role: 'faculty',
    _id: { $in: assignedFacultyIds },
    department: req.user.department
  })
    .select('name phone active campus department savedSubjects savedSubjectCampuses savedUploadedSubjects')
    .populate('department', 'name')
    .populate({
      path: 'savedSubjects',
      select: 'code name department semester',
      populate: [
        { path: 'department', select: 'name' },
        { path: 'semester', select: 'number' }
      ]
    })
    .sort('name')
    .limit(1000)
    .lean();
  await backfillHodFileCampuses();
  const subjectFiles = await HodFileUpload.find({
    ...(campus ? { campus } : {}),
    kind: { $nin: ['student-list', 'department-csv', 'training-csv'] }
  }).select('fileName content campus department').sort('-createdAt').limit(100).lean();
  const uploadedNamesByCampusAndCode = new Map();
  const subjectCampuses = [...new Set([
    campus,
    ...faculty.flatMap(member => (member.savedUploadedSubjects || []).map(subject => subject.campus || member.campus))
  ].filter(Boolean))];
  for (const currentCampus of subjectCampuses) {
    const uploaded = uploadedSubjectsFromFiles({ files: subjectFiles.filter(file => file.campus === currentCampus) });
    uploaded.forEach(subject => uploadedNamesByCampusAndCode.set(
      `${currentCampus}:${String(subject.code || '').trim().toUpperCase()}`,
      subject.name || subject.code
    ));
  }
  const historyFaculty = campus
    ? await U.find({ role: { $in: ['faculty', 'hod'] }, campus }).select('_id campus').lean()
    : [];
  const subjectsByFaculty = new Map(faculty.map(member => {
    const subjects = [];
    for (const subject of member.savedSubjects || []) {
      const source = `subject:${String(subject._id)}`;
      const mappings = (member.savedSubjectCampuses || []).filter(item => item.catalogId.endsWith(`:${source}`));
      const subjectCampuses = mappings.length ? mappings.map(item => item.campus) : [member.campus].filter(Boolean);
      subjectCampuses.forEach(subjectCampus => subjects.push({
        catalogId: `${subjectCampus}:${source}`,
        legacyCatalogId: source,
        campus: subjectCampus,
        code: subject.code,
        name: subject.name || uploadedNamesByCampusAndCode.get(`${subjectCampus}:${String(subject.code || '').trim().toUpperCase()}`) || '',
        department: subject.department?.name || '',
        semester: subject.semester?.number
      }));
    }
    for (const subject of member.savedUploadedSubjects || []) {
      const subjectCampus = subject.campus || member.campus;
      const parsed = /^(BIRT|BIRTS|BIST):(subject|upload):(.+)$/i.exec(subject.catalogId);
      const source = parsed ? `${parsed[2].toLowerCase()}:${parsed[3]}` : subject.catalogId;
      const catalogId = parsed?.[1].toUpperCase() === subjectCampus ? subject.catalogId : `${subjectCampus}:${subject.catalogId}`;
      subjects.push({
        catalogId,
        legacyCatalogId: source,
        campus: subjectCampus,
        code: subject.code,
        name: subject.name || uploadedNamesByCampusAndCode.get(`${subjectCampus}:${String(subject.code || '').trim().toUpperCase()}`) || '',
        department: subject.department || '',
        semester: subject.semester
      });
    }
    return [String(member._id), subjects];
  }));
  const catalogIds = [...new Set([...subjectsByFaculty.values()].flatMap(subjects =>
    subjects.flatMap(subject => [subject.catalogId, subject.legacyCatalogId])
  ))];
  const histories = catalogIds.length && historyFaculty.length
    ? await FacultySubjectHistory.find({
      faculty: { $in: historyFaculty.map(member => member._id) },
      catalogId: { $in: catalogIds }
    }).select('faculty catalogId date createdAt students totalStudents').lean()
    : [];
  const data = faculty.map(member => {
    const subjects = subjectsByFaculty.get(String(member._id)) || [];
    const averages = subjects.map(subject => {
      const relevantHistories = histories.filter(history => {
        return String(history.faculty) === String(member._id)
          && (history.catalogId === subject.catalogId || history.catalogId === subject.legacyCatalogId);
      }).slice(0, 3);
      const average = averageRecentAttendance(
        relevantHistories,
        relevantHistories.find(history => history.totalStudents == null)?.students?.length || 0
      );
      subject.totalDays = relevantHistories.length;
      subject.averageAttendance = average?.percentage ?? null;
      return average?.percentage;
    }).filter(value => value != null);
    const averageAttendance = averageOfSubjectPercentages(averages);
    return {
      _id: member._id,
      name: member.name,
      phone: member.phone,
      department: member.department?.name || '',
      campus: member.campus || '',
      active: member.active !== false,
      averageAttendance,
      subjects
    };
  });
  res.json({ success: true, data });
}));
r.delete('/faculty/:id', ah(async (req, res) => {
  const campus = await campusForHod(req.user);
  if (!campus) throw fail(404, 'Faculty not found in your department and college.');
  const assignedFacultyIds = await assignedFacultyIdsForDepartment(req.user, campus);
  const id = oid(req.params.id);
  const faculty = await U.findOne({
    _id: id,
    role: 'faculty',
    department: req.user.department
  });
  if (!faculty || !assignedFacultyIds.some(assignedId => String(assignedId) === String(faculty._id))) {
    throw fail(404, 'Faculty not found in your department classes and college.');
  }

  await U.findByIdAndDelete(id);
  await audit(req, 'hod.faculty.delete', 'User', id, {
    name: faculty.name,
    email: faculty.email,
    department: faculty.department,
    campus: faculty.campus
  }, null);
  res.json({ success: true, data: { id: String(id) } });
}));
r.patch('/faculty/:id/status', validate(z.object({ active: z.boolean() }).strict()), ah(async (req, res) => {
  const { active } = req.body;
  const campus = await campusForHod(req.user);
  if (!campus) throw fail(404, 'Faculty not found in your department and college.');
  const assignedFacultyIds = await assignedFacultyIdsForDepartment(req.user, campus);
  const faculty = await U.findOne({
    _id: oid(req.params.id),
    role: 'faculty',
    department: req.user.department
  });
  if (!faculty || !assignedFacultyIds.some(id => String(id) === String(faculty._id))) {
    throw fail(404, 'Faculty not found in your department classes and college.');
  }
  if (faculty.active === active) return res.json({ success: true, data: { id: faculty.id, active: faculty.active } });

  const before = { active: faculty.active, deactivationNotice: faculty.deactivationNotice };
  if (active) {
    faculty.active = true;
    faculty.deactivationNotice = undefined;
  } else {
    faculty.active = false;
    faculty.deactivationNotice = `Your account was deactivated by HOD ${req.user.name}. Please contact them to request activation.`;
    faculty.tokenVersion += 1;
  }
  await faculty.save();
  audit(req, active ? 'hod.faculty.activate' : 'hod.faculty.deactivate', 'User', faculty._id, before, {
    active: faculty.active,
    deactivationNotice: faculty.deactivationNotice
  });
  res.json({ success: true, data: { id: faculty.id, active: faculty.active } });
}));
r.patch('/students/:id/status', validate(z.object({ active: z.boolean() }).strict()), ah(async (req, res) => {
  const { active } = req.body;
  const id = oid(req.params.id);
  const campus = await campusForHod(req.user);
  if (!campus) throw fail(404, 'Student not found in your department and college.');
  const student = await U.findOne({ _id: id, role: 'student', department: req.user.department, campus });
  if (!student) throw fail(404, 'Student not found in your department.');
  if (student.active === active) return res.json({ success: true, data: { id: student.id, active: student.active } });

  const before = { active: student.active, deactivationNotice: student.deactivationNotice };
  if (active) {
    student.active = true;
    student.deactivationNotice = undefined;
  } else {
    student.active = false;
    student.deactivationNotice = `Your account was deactivated by HOD ${req.user.name}. Please contact them to request activation.`;
    student.tokenVersion += 1;
  }
  await student.save();
  audit(req, active ? 'hod.student.activate' : 'hod.student.deactivate', 'User', student._id, before, {
    active: student.active,
    deactivationNotice: student.deactivationNotice
  });
  res.json({ success: true, data: { id: student.id, active: student.active } });
}));
r.get('/files', ah(async (req, res) => {
  await backfillHodFileCampuses();
  const campus = await campusForHod(req.user);
  const kind = typeof req.query.kind === 'string' ? req.query.kind : '';
  if (kind && !['general', 'student-list', 'subject-list', ...sectionCsvKinds].includes(kind)) {
    throw fail(400, 'Invalid file type.');
  }
  const files = await HodFileUpload.find({
    ...fileAccessFilter(req.user, campus),
    ...(kind
      ? {
          kind,
          ...(departmentScopedFileKinds.includes(kind) ? { department: req.user.department } : {})
        }
      : {
          $or: [
            { kind: { $nin: departmentScopedFileKinds } },
            { kind: { $in: departmentScopedFileKinds }, department: req.user.department }
          ]
        })
  })
    .select('department fileName kind contentType size createdAt updatedAt')
    .populate('department', 'name')
    .sort('-createdAt')
    .limit(100)
    .lean();
  res.json({
    success: true,
    data: files.map(file => ({
      ...file,
      canManage: true
    }))
  });
}));
r.get('/files/:id/preview', ah(async (req, res) => {
  await backfillHodFileCampuses();
  const campus = await campusForHod(req.user);
  const file = await HodFileUpload.findOne(scopedFileAccessFilter(req.user, campus, req.params.id)).select('fileName content');
  if (!file) throw fail(404, 'File not found in your college.');
  const extension = file.fileName.slice(file.fileName.lastIndexOf('.')).toLowerCase();
  const rows = spreadsheetRows(file.content, extension);
  res.json({ success: true, data: { fileName: file.fileName, rows: rows.slice(0, 500), totalRows: rows.length, truncated: rows.length > 500 } });
}));
r.post('/files', require('express').raw({ type: 'application/octet-stream', limit: '2mb' }), ah(async (req, res) => {
  const fileName = typeof req.query.fileName === 'string' ? req.query.fileName.trim() : '';
  const kind = typeof req.query.kind === 'string' ? req.query.kind : 'general';
  const replaceId = typeof req.query.replaceId === 'string' ? req.query.replaceId : '';
  if (!fileName || fileName.length > 255 || /[\\/\0-\x1f\x7f]/.test(fileName)) {
    throw fail(400, 'Provide a valid CSV or Excel file name.');
  }
  if (!['general', 'student-list', 'subject-list', ...sectionCsvKinds].includes(kind)) throw fail(400, 'Invalid file type.');
  if (replaceId && !/^[a-f\d]{24}$/i.test(replaceId)) throw fail(400, 'Invalid file to replace.');
  const extension = fileName.slice(fileName.lastIndexOf('.')).toLowerCase();
  const contentTypes = {
    '.csv': 'text/csv',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  };
  if (!contentTypes[extension]) throw fail(400, 'Only .csv, .xls, or .xlsx files are allowed.');
  if (!Buffer.isBuffer(req.body)) throw fail(400, 'The selected file could not be read.');
  const uploadedRows = sectionCsvKinds.includes(kind) && !replaceId ? [] : spreadsheetRows(req.body, extension);
  const campus = await campusForHod(req.user);
  let replacedFile;
  if (replaceId) {
    await backfillHodFileCampuses();
    replacedFile = await HodFileUpload.findOne(scopedFileAccessFilter(req.user, campus, replaceId))
      .select('fileName department campus kind content');
    if (!replacedFile) throw fail(404, 'File to replace was not found in your college.');
    if ((sectionCsvKinds.includes(kind) || sectionCsvKinds.includes(replacedFile.kind)) && kind !== replacedFile.kind) {
      throw fail(400, 'CSV files can only replace files in the same section.');
    }
  }
  let upload, rowChanges = { added: uploadedRows.length, removed: 0 };
  if (replacedFile) {
    const previousFileName = replacedFile.fileName;
    const previousDepartment = replacedFile.department;
    const previousExtension = previousFileName.slice(previousFileName.lastIndexOf('.')).toLowerCase();
    const previousRows = spreadsheetRows(replacedFile.content, previousExtension);
    rowChanges = spreadsheetDiff(previousRows, uploadedRows);
    replacedFile.kind = kind;
    replacedFile.fileName = fileName;
    replacedFile.contentType = contentTypes[extension];
    replacedFile.size = req.body.length;
    replacedFile.content = req.body;
    upload = await replacedFile.save();
    audit(req, 'hod.file.replace', 'HodFileUpload', upload._id, {
      fileName: previousFileName,
      department: previousDepartment,
      rowsRemoved: rowChanges.removed
    }, { fileName, department: previousDepartment, rowsAdded: rowChanges.added });
  } else {
    upload = await HodFileUpload.create({
      department: req.user.department,
      ...(campus ? { campus } : {}),
      kind,
      fileName,
      contentType: contentTypes[extension],
      size: req.body.length,
      content: req.body
    });
    audit(req, 'hod.file.upload', 'HodFileUpload', upload._id, null, { fileName, department: req.user.department });
  }
  res.status(replacedFile ? 200 : 201).json({ success: true, data: {
    _id: upload._id,
    fileName: upload.fileName,
    contentType: upload.contentType,
    createdAt: upload.createdAt,
    updatedAt: upload.updatedAt,
    ...(replacedFile ? rowChanges : {})
  } });
}));
r.put('/files/:id/rows/:rowIndex', require('express').raw({ type: 'application/octet-stream', limit: '2mb' }), ah(async (req, res) => {
  const rowIndex = Number(req.params.rowIndex);
  if (!Number.isSafeInteger(rowIndex) || rowIndex < 0) throw fail(400, 'Invalid row number.');
  let body = req.body;
  if (Buffer.isBuffer(body)) {
    try { body = JSON.parse(body.toString('utf8')); }
    catch { throw fail(400, 'Invalid row data.'); }
  }
  const parsed = z.object({ cells: z.array(z.string().max(10000)).max(200) }).strict().safeParse(body);
  if (!parsed.success) throw fail(400, 'A row can contain up to 200 cells, each up to 10,000 characters.');
  await backfillHodFileCampuses();
  const campus = await campusForHod(req.user);
  const file = await HodFileUpload.findOne(scopedFileAccessFilter(req.user, campus, req.params.id)).select('fileName content');
  if (!file) throw fail(404, 'File not found in your college.');
  const extension = file.fileName.slice(file.fileName.lastIndexOf('.')).toLowerCase();
  const rows = spreadsheetRows(file.content, extension);
  if (rowIndex >= rows.length) throw fail(404, 'Row not found in this file.');
  rows[rowIndex] = parsed.data.cells;
  const content = writeSpreadsheetRows(rows, extension);
  if (content.length > 2 * 1024 * 1024) throw fail(400, 'Edited file must be 2 MB or smaller.');
  file.content = content;
  file.size = content.length;
  await file.save();
  audit(req, 'hod.file.row.update', 'HodFileUpload', file._id, { fileName: file.fileName, row: rowIndex + 1 }, { fileName: file.fileName, row: rowIndex + 1 });
  res.json({ success: true, data: { updated: true } });
}));
r.delete('/files/:id/rows/:rowIndex', ah(async (req, res) => {
  const rowIndex = Number(req.params.rowIndex);
  if (!Number.isSafeInteger(rowIndex) || rowIndex < 0) throw fail(400, 'Invalid row number.');
  await backfillHodFileCampuses();
  const campus = await campusForHod(req.user);
  const file = await HodFileUpload.findOne(scopedFileAccessFilter(req.user, campus, req.params.id)).select('fileName content');
  if (!file) throw fail(404, 'File not found in your college.');
  const extension = file.fileName.slice(file.fileName.lastIndexOf('.')).toLowerCase();
  const rows = spreadsheetRows(file.content, extension);
  if (rowIndex >= rows.length) throw fail(404, 'Row not found in this file.');
  rows.splice(rowIndex, 1);
  const content = writeSpreadsheetRows(rows, extension);
  if (content.length > 2 * 1024 * 1024) throw fail(400, 'Edited file must be 2 MB or smaller.');
  file.content = content;
  file.size = content.length;
  await file.save();
  audit(req, 'hod.file.row.delete', 'HodFileUpload', file._id, { fileName: file.fileName, row: rowIndex + 1 }, null);
  res.json({ success: true, data: { deleted: true } });
}));
r.get('/files/:id', ah(async (req, res) => {
  await backfillHodFileCampuses();
  const campus = await campusForHod(req.user);
  const file = await HodFileUpload.findOne(scopedFileAccessFilter(req.user, campus, req.params.id)).select('fileName contentType content');
  if (!file) throw fail(404, 'File not found in your college.');
  res.type(file.contentType).attachment(file.fileName).send(file.content);
}));
r.delete('/files/:id', ah(async (req, res) => {
  await backfillHodFileCampuses();
  const campus = await campusForHod(req.user);
  const file = await HodFileUpload.findOneAndDelete(scopedFileAccessFilter(req.user, campus, req.params.id));
  if (!file) throw fail(404, 'File not found in your college.');
  audit(req, 'hod.file.delete', 'HodFileUpload', file._id, { fileName: file.fileName }, null);
  res.json({ success: true });
}));
r.post('/students/import', validate(z.object({
  students: z.array(z.record(z.string(), z.unknown())).min(1).max(500)
}).strict()), ah(async (req, res) => {
  let imported = 0, skipped = 0;
  const errors = [];
  const field = (row, names) => {
    const entry = Object.entries(row).find(([key, value]) =>
      names.includes(key.toLowerCase().replace(/[\s-]+/g, '_')) && typeof value === 'string' && value.trim()
    );
    return entry ? entry[1].trim() : '';
  };
  for (const [index, row] of req.body.students.entries()) {
    const name = field(row, ['name', 'full_name', 'student_name']);
    const email = field(row, ['email', 'email_address', 'gmail']).toLowerCase();
    const instId = field(row, ['instid', 'institution_id', 'student_id', 'enrollment_number', 'enrollment_no']);
    const rollNo = field(row, ['rollno', 'roll_no', 'roll_number']);
    const password = field(row, ['password', 'pass']);
    const branch = field(row, ['branch']);
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !passwordSchema.safeParse(password).success) {
      skipped++;
      errors.push(`Row ${index + 2}: provide a name, valid email, and a password of exactly 6 characters.`);
      continue;
    }
    if (await U.exists({ $or: [{ email }, ...(instId ? [{ instId }] : [])] })) {
      skipped++;
      errors.push(`Row ${index + 2}: email or institution ID already exists.`);
      continue;
    }
    try {
      await U.create({
        name: name.slice(0, 100),
        email,
        instId: instId.slice(0, 30) || undefined,
        rollNo: rollNo.slice(0, 30) || undefined,
        branch: branch.slice(0, 40) || undefined,
        campus: req.user.campus,
        department: req.user.department,
        role: 'student',
        active: true,
        passwordHash: await bcrypt.hash(password, 12)
      });
      imported++;
    } catch (error) {
      skipped++;
      errors.push(`Row ${index + 2}: ${error.message}`);
    }
  }
  audit(req, 'hod.student.import', 'User', null, null, { imported, skipped, department: req.user.department });
  res.json({ success: true, data: { imported, skipped, errors } });
}));
async function deleteSubjectRecords(subjectIds, session) {
  const sessions = await S.find({ subject: { $in: subjectIds } }).select('_id').session(session).lean();
  const records = await AR.find({ subject: { $in: subjectIds } }).select('_id').session(session).lean();
  const sessionIds = sessions.map(item => item._id);
  const recordIds = records.map(item => item._id);
  await CR.deleteMany({
    $or: [
      { subject: { $in: subjectIds } },
      { session: { $in: sessionIds } },
      { record: { $in: recordIds } }
    ]
  }, { session });
  await AR.deleteMany({ subject: { $in: subjectIds } }, { session });
  await S.deleteMany({ subject: { $in: subjectIds } }, { session });
  await require('../models/FacultyAssignment').deleteMany({ subject: { $in: subjectIds } }, { session });
}

r.get('/subjects', ah(async (req, res) => {
  const subjects = await require('../models/Subject').find({ department: req.user.department })
    .sort('code').limit(1000).populate('semester', 'name number');
  res.json({ success: true, data: subjects });
}));
r.patch('/subjects/:id', validate(z.object({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(1).max(120),
  semesterNumber: z.number().int().min(1).max(12)
}).strict()), ah(async (req, res) => {
  const Subject = require('../models/Subject'), Semester = require('../models/Semester');
  const id = oid(req.params.id);
  const before = await Subject.findOne({ _id: id, department: req.user.department });
  if (!before) throw fail(404, 'Subject not found in your department');
  const semester = await Semester.findOne({ number: req.body.semesterNumber });
  if (!semester) throw fail(400, `Semester ${req.body.semesterNumber} does not exist`);
  const updated = await Subject.findOneAndUpdate(
    { _id: id, department: req.user.department },
    { code: req.body.code.toUpperCase(), name: req.body.name, semester: semester._id },
    { new: true, runValidators: true }
  ).populate('semester', 'name number');
  audit(req, 'hod.subject.update', 'Subject', id, before, updated);
  res.json({ success: true, data: updated });
}));
r.delete('/subjects/:id', ah(async (req, res) => {
  const Subject = require('../models/Subject'), id = oid(req.params.id);
  const subject = await Subject.findOne({ _id: id, department: req.user.department });
  if (!subject) throw fail(404, 'Subject not found in your department');
  const session = await Subject.startSession();
  try {
    await session.withTransaction(async () => {
      await deleteSubjectRecords([id], session);
      await Subject.deleteOne({ _id: id, department: req.user.department }, { session });
    });
  } finally {
    await session.endSession();
  }
  audit(req, 'hod.subject.delete', 'Subject', id, subject, null);
  res.json({ success: true });
}));
r.get('/forms', ah(async (req, res) => {
  const forms = await StudentForm.find({ hod: req.user._id })
    .select('studentName name enrollmentNumber semester description readAt status lectureCount createdAt')
    .sort('-createdAt')
    .limit(100)
    .lean();
  res.json({ success: true, data: forms });
}));
r.patch('/forms/:id/read', ah(async (req, res) => {
  const id = oid(req.params.id);
  await StudentForm.updateOne(
    { _id: id, hod: req.user._id, readAt: null },
    { $set: { readAt: new Date() } }
  );
  const form = await StudentForm.findOne({ _id: id, hod: req.user._id }).select('readAt');
  if (!form) throw fail(404, 'Student form not found.');
  res.json({ success: true, data: { readAt: form.readAt } });
}));
r.patch('/forms/:id/accept', validate(z.object({
  lectureCount: z.coerce.number().int().min(1).max(10000)
}).strict()), ah(async (req, res) => {
  const form = await StudentForm.findOneAndUpdate(
    { _id: oid(req.params.id), hod: req.user._id, status: { $in: [null, 'pending'] } },
    { $set: { status: 'accepted', lectureCount: req.body.lectureCount, reviewedAt: new Date() } },
    { new: true, runValidators: true }
  ).select('status lectureCount');
  if (!form) {
    const exists = await StudentForm.exists({ _id: oid(req.params.id), hod: req.user._id });
    if (!exists) throw fail(404, 'Student form not found.');
    throw fail(409, 'This student form has already been reviewed.');
  }
  res.json({ success: true, data: { status: form.status, lectureCount: form.lectureCount } });
}));
r.patch('/forms/:id/reject', ah(async (req, res) => {
  const form = await StudentForm.findOneAndUpdate(
    { _id: oid(req.params.id), hod: req.user._id, status: { $in: [null, 'pending'] } },
    { $set: { status: 'rejected', reviewedAt: new Date() }, $unset: { lectureCount: 1 } },
    { new: true, runValidators: true }
  ).select('status');
  if (!form) {
    const exists = await StudentForm.exists({ _id: oid(req.params.id), hod: req.user._id });
    if (!exists) throw fail(404, 'Student form not found.');
    throw fail(409, 'This student form has already been reviewed.');
  }
  res.json({ success: true, data: { status: form.status } });
}));
r.get('/reports', ah(async (req, res) => res.json({ success: true, data: await rep.run(req.user, {}) })));
module.exports = r;

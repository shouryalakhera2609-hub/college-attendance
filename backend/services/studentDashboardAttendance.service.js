const User = require('../models/User');
const FacultySubjectHistory = require('../models/FacultySubjectHistory');
const HodFileUpload = require('../models/HodFileUpload');
const Semester = require('../models/Semester');
const attendanceService = require('./attendance.service');
const { uploadedSubjectsForStudent, uploadedBatchSubjectsFromFiles } = require('../utils/uploadedSubjects');
const { backfillHodFileCampuses } = require('../utils/hodFileCampus');
const { normalizeRosterValue, parseStudentRosterFile } = require('../utils/studentRoster');
const StudentForm = require('../models/StudentForm');
const { hodHistoryOwnerIds } = require('../utils/hodDepartmentAttendance');

async function getStudentAttendanceData(user) {
  const [summary, approvedOtherAttendance] = await Promise.all([
    attendanceService.summary({ student: user._id }),
    StudentForm.aggregate([
      { $match: { student: user._id, status: 'accepted' } },
      { $group: { _id: null, lectures: { $sum: '$lectureCount' } } }
    ])
  ]);
  summary.otherAttendance = approvedOtherAttendance[0]?.lectures || 0;
  let uploadedSubjects = [];
  if (user.campus && user.department) {
    await backfillHodFileCampuses();
    const [semester, files] = await Promise.all([
      user.semester ? Semester.findById(user.semester).select('number').lean() : null,
      HodFileUpload.find({
        campus: user.campus,
        $or: [
          { kind: 'general' },
          { kind: 'subject-list', department: user.department },
          { kind: 'student-list', department: user.department },
          { kind: { $in: ['department-csv', 'training-csv'] }, department: user.department }
        ]
      })
        .select('fileName content kind department')
        .populate('department', 'name')
        .sort('-createdAt')
        .limit(100)
        .lean()
    ]);
    if (semester) uploadedSubjects = uploadedSubjectsForStudent({
      files: files.filter(file => ['general', 'subject-list'].includes(file.kind)),
      semester: semester.number,
      branch: user.branch
    });
    const studentBatches = new Set(user.studentBatches || []);
    const studentName = normalizeRosterValue(user.name);
    const studentEnrollment = new Set([user.rollNo, user.instId].map(normalizeRosterValue).filter(Boolean));
    for (const file of files.filter(item => item.kind === 'student-list')) {
      try {
        const roster = parseStudentRosterFile(file);
        if (roster.entries.some(entry => entry.normalizedName === studentName
          && studentEnrollment.has(entry.normalizedEnrollment))) {
          if (roster.batch) studentBatches.add(roster.batch);
        }
      } catch (error) {
        if (error.status !== 400) throw error;
        console.warn(`Skipping unreadable student roster "${file.fileName}" in student attendance: ${error.message}`);
      }
    }
    uploadedSubjects.push(...uploadedBatchSubjectsFromFiles({
      files,
      batches: [...studentBatches]
    }));
    const uniqueSubjects = new Map();
    uploadedSubjects.forEach(subject => {
      const key = `${subject.trainingLecture ? 'training' : 'department'}:${String(subject.code).trim().toUpperCase()}`;
      if (!uniqueSubjects.has(key)) uniqueSubjects.set(key, subject);
    });
    uploadedSubjects = [...uniqueSubjects.values()].sort((a, b) =>
      Number(Boolean(a.trainingLecture)) - Number(Boolean(b.trainingLecture))
        || String(a.code).localeCompare(String(b.code))
    );
  }
  const codes = uploadedSubjects.map(subject => subject.code).filter(Boolean);
  let histories = [];
  if (codes.length) {
    const [currentFacultyIds, oldHodIds] = await Promise.all([
      User.distinct('_id', { role: { $in: ['faculty', 'hod'] }, campus: user.campus }),
      hodHistoryOwnerIds({ department: user.department, campus: user.campus })
    ]);
    const facultyIds = [...new Set([...currentFacultyIds, ...oldHodIds].map(String))];
    histories = facultyIds.length ? await FacultySubjectHistory.find({
      faculty: { $in: facultyIds },
      code: { $in: codes }
    }).select('code date lectureNo students').sort({ date: -1 }).lean() : [];
  }
  return { summary, uploadedSubjects, histories };
}

module.exports = { getStudentAttendanceData };

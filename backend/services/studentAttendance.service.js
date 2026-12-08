const AttendanceRecord = require('../models/AttendanceRecord');
const StudentForm = require('../models/StudentForm');
const FacultySubjectHistory = require('../models/FacultySubjectHistory');
const HodFileUpload = require('../models/HodFileUpload');
const User = require('../models/User');
const { hodHistoryOwnerIds } = require('../utils/hodDepartmentAttendance');
const { uploadedSubjectsForStudent, uploadedBatchSubjectsFromFiles } = require('../utils/uploadedSubjects');
const hodFileCampus = require('../utils/hodFileCampus');
const { overallAttendancePercentage } = require('../utils/studentAttendance');
const { normalizeRosterValue, parseStudentRosterFile } = require('../utils/studentRoster');

const normalizeCode = code => String(code || '').replace(/[^a-z0-9]/gi, '').toLowerCase();

exports.getAverageAttendanceByStudent = async (students, campus) => {
  const averages = new Map();
  if (!students.length) return averages;

  await hodFileCampus.backfillHodFileCampuses();
  const studentIds = students.map(student => student._id);
  const department = students[0].department?._id || students[0].department;
  const departmentIds = [...new Set(students
    .map(student => String(student.department?._id || student.department || ''))
    .filter(Boolean))];
  const [files, facultyIds, recordTotals, otherAttendanceTotals, historicalHodIds] = await Promise.all([
    HodFileUpload.find({
      campus,
      $or: [
        { kind: 'general' },
        ...(department ? [{ kind: 'subject-list', department }, { kind: 'student-list', department },
          { kind: { $in: ['department-csv', 'training-csv'] }, department }] : [])
      ]
    })
      .select('fileName content kind department')
      .populate('department', 'name')
      .sort('-createdAt')
      .limit(100)
      .lean(),
    User.distinct('_id', { role: { $in: ['faculty', 'hod'] }, campus }),
    AttendanceRecord.aggregate([
      { $match: { student: { $in: studentIds } } },
      {
        $group: {
          _id: '$student',
          present: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } },
          absent: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } }
        }
      }
    ]),
    StudentForm.aggregate([
      { $match: { student: { $in: studentIds }, status: 'accepted' } },
      { $group: { _id: '$student', lectures: { $sum: '$lectureCount' } } }
    ]),
    Promise.all(departmentIds.map(departmentId =>
      hodHistoryOwnerIds({ department: departmentId, campus })
    ))
  ]);
  const uploadedByStudent = new Map();
  const codes = new Set();
  const subjectFiles = files.filter(file => ['general', 'subject-list'].includes(file.kind));
  const rosterFiles = files.filter(file => file.kind === 'student-list');
  const batchFiles = files.filter(file => ['department-csv', 'training-csv'].includes(file.kind));
  for (const student of students) {
    const uploadedSubjects = student.semester
      ? uploadedSubjectsForStudent({ files: subjectFiles, semester: student.semester.number, branch: student.branch })
      : [];
    const batches = new Set(student.studentBatches || []);
    const normalizedName = normalizeRosterValue(student.name);
    const enrollments = new Set([student.rollNo, student.instId].map(normalizeRosterValue).filter(Boolean));
    for (const file of rosterFiles) {
      try {
        const roster = parseStudentRosterFile(file);
        if (roster.entries.some(entry => entry.normalizedName === normalizedName
          && enrollments.has(entry.normalizedEnrollment)) && roster.batch) {
          batches.add(roster.batch);
        }
      } catch (error) {
        if (error.status !== 400) throw error;
        console.warn(`Skipping unreadable student roster "${file.fileName}" in HOD student attendance: ${error.message}`);
      }
    }
    uploadedSubjects.push(...uploadedBatchSubjectsFromFiles({ files: batchFiles, batches: [...batches] }));
    const uniqueSubjects = new Map();
    for (const subject of uploadedSubjects) {
      const key = `${subject.trainingLecture === true ? 'training' : 'department'}:${normalizeCode(subject.code)}`;
      if (!uniqueSubjects.has(key)) uniqueSubjects.set(key, subject);
    }
    const studentSubjects = [...uniqueSubjects.values()];
    uploadedByStudent.set(String(student._id), studentSubjects);
    studentSubjects.forEach(subject => codes.add(subject.code));
  }
  const historyOwnerIds = [...new Set([...facultyIds, ...historicalHodIds.flat()].map(String))];
  const histories = codes.size && historyOwnerIds.length
    ? await FacultySubjectHistory.find({ faculty: { $in: historyOwnerIds }, code: { $in: [...codes] } })
      .select('code students')
      .lean()
    : [];
  const historiesByCode = new Map();
  for (const history of histories) {
    const key = normalizeCode(history.code);
    if (!historiesByCode.has(key)) historiesByCode.set(key, []);
    historiesByCode.get(key).push(history);
  }
  const totalsByStudent = new Map(recordTotals.map(total => [String(total._id), total]));
  const otherAttendanceByStudent = new Map(otherAttendanceTotals.map(total => [String(total._id), total.lectures]));
  for (const student of students) {
    const studentId = String(student._id);
    const uploadedSubjects = uploadedByStudent.get(studentId) || [];
    const subjectCodes = [...new Set(uploadedSubjects.map(subject => normalizeCode(subject.code)))];
    const relevantHistories = subjectCodes.flatMap(code => historiesByCode.get(code) || []);
    const totals = totalsByStudent.get(studentId) || { present: 0, absent: 0 };
    averages.set(studentId, overallAttendancePercentage({
      present: totals.present,
      absent: totals.absent,
      histories: relevantHistories,
      uploadedSubjects,
      studentId: student._id,
      studentRollNo: student.rollNo || student.instId,
      otherAttendance: otherAttendanceByStudent.get(studentId) || 0
    }));
  }
  return averages;
};

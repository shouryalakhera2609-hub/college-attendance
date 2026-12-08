const r = require('express').Router(), { z } = require('zod'), AR = require('../models/AttendanceRecord'), CR = require('../models/CorrectionRequest'), U = require('../models/User'), En = require('../models/Enrollment'), Subject = require('../models/Subject'), StudentForm = require('../models/StudentForm');
const { authenticate } = require('../middleware/authenticate'), authorize = require('../middleware/authorize'), validate = require('../middleware/validate');
const { ah, fail, zid, oid, audit } = require('../utils/helpers');
const { getStudentAttendanceData } = require('../services/studentDashboardAttendance.service');
const { mergeFacultySubjectHistory } = require('../utils/studentAttendance');
r.use(authenticate, authorize('student'));
r.get('/attendance', ah(async (req, res) => {
  const { summary, uploadedSubjects, histories } = await getStudentAttendanceData(req.user);
  mergeFacultySubjectHistory(summary, histories, uploadedSubjects, req.user._id, req.user.rollNo || req.user.instId);
  res.json({ success: true, data: summary });
}));
r.get('/dashboard', ah(async (req, res) => {
  const { summary, uploadedSubjects, histories } = await getStudentAttendanceData(req.user);
  summary.recent = await AR.find({ student: req.user._id }).sort('-date').limit(6).populate('subject', 'code name').populate('session', 'period').select('date status subject session');
  mergeFacultySubjectHistory(summary, histories, uploadedSubjects, req.user._id, req.user.rollNo || req.user.instId);
  res.json({ success: true, data: { ...summary, uploadedSubjects } });
}));
const hq = z.object({ subject: zid.optional(), status: z.enum(['present', 'absent', 'excused']).optional(), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), page: z.coerce.number().int().min(1).max(1000).default(1) });
r.get('/attendance/history', validate(hq, 'query'), ah(async (req, res) => {
  const q = req.validated, m = { student: req.user._id }, lim = 10;
  if (q.subject) m.subject = oid(q.subject); if (q.status) m.status = q.status;
  if (q.from || q.to) { m.date = {}; if (q.from) m.date.$gte = new Date(q.from + 'T00:00:00Z'); if (q.to) m.date.$lte = new Date(q.to + 'T00:00:00Z'); }
  const [rows, total] = await Promise.all([AR.find(m).sort('-date').skip((q.page - 1) * lim).limit(lim).populate('subject', 'code name').populate('session', 'period').select('date status subject session'), AR.countDocuments(m)]);
  res.json({ success: true, data: { rows, total, page: q.page, pages: Math.ceil(total / lim) } });
}));
const subjectHistoryQuery = z.object({ code: z.string().trim().min(1).max(100) });
r.get('/attendance/subject-history', validate(subjectHistoryQuery, 'query'), ah(async (req, res) => {
  const code = req.validated.code.toUpperCase();
  const [subjectIds, { uploadedSubjects, histories }] = await Promise.all([
    Subject.find({ code }).distinct('_id'),
    getStudentAttendanceData(req.user)
  ]);
  const [records, subjectHistory] = await Promise.all([
    subjectIds.length
      ? AR.find({ student: req.user._id, subject: { $in: subjectIds } }).sort('-date').limit(6).populate('subject', 'code name').populate('session', 'period').select('date status subject session')
      : [],
    Promise.resolve(histories.filter(history => history.code.trim().toUpperCase() === code))
  ]);
  const uploadedSubject = uploadedSubjects.find(subject => subject.code.trim().toUpperCase() === code);
  const recent = [
    ...records,
    ...subjectHistory.map(history => ({
      date: new Date(`${history.date}T00:00:00Z`),
      status: (history.students || []).some(student => String(student.id) === String(req.user._id)) ? 'present' : 'absent',
      lectureNo: history.lectureNo,
      subject: { code: uploadedSubject?.code || code, name: uploadedSubject?.name || '-' },
      session: null
    }))
  ].sort((a, b) => new Date(b.date) - new Date(a.date)
    || (b.session?.period || b.lectureNo || 0) - (a.session?.period || a.lectureNo || 0)).slice(0, 6);
  res.json({ success: true, data: { rows: recent } });
}));
r.get('/profile', ah(async (req, res) => {
  const u = await U.findById(req.user._id).populate('department', 'name code').populate('semester', 'name number'), en = await En.findOne({ student: u._id }).sort('-createdAt').populate({ path: 'section', populate: { path: 'semester', select: 'name number' } });
  res.json({ success: true, data: { user: u.toSafe(), department: u.department, section: en && en.section && en.section.name, semester: en && en.section && en.section.semester && en.section.semester.name || u.semester?.name, term: en && en.term } });
}));
const studentFormSchema = z.object({
  name: z.string().trim().min(1).max(100),
  enrollmentNumber: z.string().trim().min(1).max(100),
  semester: z.string().trim().min(1).max(40),
  description: z.string().trim().min(1).max(5000)
}).strict();
r.post('/forms', validate(studentFormSchema), ah(async (req, res) => {
  const enrollment = await En.findOne({ student: req.user._id }).sort('-createdAt').populate('section', 'department campus').lean();
  const department = req.user.department || enrollment?.section?.department;
  const campus = req.user.campus || enrollment?.section?.campus;
  if (!department || !campus) throw fail(409, 'Your department and college could not be determined. Contact your HOD.');
  const hod = await U.findOne({ role: 'hod', department, campus, active: true }).select('_id');
  if (!hod) throw fail(409, 'No active HOD was found for your department and college.');
  const form = await StudentForm.create({
    student: req.user._id,
    hod: hod._id,
    studentName: req.user.name,
    ...req.body
  });
  res.status(201).json({ success: true, data: { id: String(form._id) } });
}));
module.exports = r;

const r = require('express').Router(), bcrypt = require('bcrypt'), crypto = require('node:crypto'), rateLimit = require('express-rate-limit'), { z } = require('zod');
const User = require('../models/User'), { authenticate, setSession, clearSession } = require('../middleware/authenticate');
const validate = require('../middleware/validate'), { ah, fail, audit } = require('../utils/helpers');
const RegistrationOtp = require('../models/RegistrationOtp');
const PasswordResetOtp = require('../models/PasswordResetOtp');
const HodId = require('../models/HodId');
const HodLoginOtp = require('../models/HodLoginOtp');
const HodFacultyId = require('../models/HodFacultyId');
const FacultyLoginOtp = require('../models/FacultyLoginOtp');
const Department = require('../models/Department');
const Semester = require('../models/Semester');
const Section = require('../models/Section');
const Enrollment = require('../models/Enrollment');
const { createOtp, hashOtp, matchesOtp, expiryDate } = require('../utils/registrationOtp');
const { sendRegistrationOtp, sendPasswordResetOtp, sendHodLoginOtp, sendFacultyLoginOtp } = require('../services/email.service');
const { branchMatches } = require('../utils/uploadedSubjects');
const uniqueUploadedDepartments = require('../utils/registrationDepartments');
const uniqueUploadedBranches = require('../utils/registrationBranches');
const { passwordSchema } = require('../utils/password');
const { phoneNumberSchema } = require('../utils/phoneNumberSchema');
const resolveHodDepartment = require('../utils/hodDepartment');
const HodFileUpload = require('../models/HodFileUpload');
const { backfillHodFileCampuses } = require('../utils/hodFileCampus');
const { normalizeRosterValue, attendanceSectionFromEnrollment, parseStudentRosterFile } = require('../utils/studentRoster');
const {
  findFacultyIdUser,
  assertFacultyEmailAvailable,
  synchronizeFacultyIdUser
} = require('../utils/facultyIdUser');
const DUMMY = bcrypt.hashSync('timing-equalizer', 12);
const limiter = rateLimit({ windowMs: 15 * 60000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many attempts. Try again later.' } });
const studentRosterLoginLimiter = rateLimit({ windowMs: 15 * 60000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many student sign-in attempts. Try again later.' } });
const registrationLimiter = rateLimit({ windowMs: 15 * 60000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many registration attempts. Try again later.' } });
const verificationLimiter = rateLimit({ windowMs: 15 * 60000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many verification attempts. Try again later.' } });
const passwordResetRequestLimiter = rateLimit({ windowMs: 15 * 60000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many password reset requests. Try again later.' } });
const hodQuickLoginLimiter = rateLimit({ windowMs: 15 * 60000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many HOD login attempts. Try again later.' } });
const facultyQuickLoginLimiter = rateLimit({ windowMs: 15 * 60000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many faculty login attempts. Try again later.' } });
const hodLoginRequestLimiter = rateLimit({ windowMs: 15 * 60000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many HOD sign-in requests. Try again later.' } });
const hodLoginVerificationLimiter = rateLimit({ windowMs: 15 * 60000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many verification attempts. Try again later.' } });
const facultyLoginRequestLimiter = rateLimit({ windowMs: 15 * 60000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many faculty sign-in requests. Try again later.' } });
const facultyLoginVerificationLimiter = rateLimit({ windowMs: 15 * 60000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many verification attempts. Try again later.' } });
const schema = z.object({
  identifier: z.string().trim().min(3).max(100),
  password: z.string().min(1).max(128),
  campus: z.enum(['BIRT', 'BIRTS', 'BIST']).optional()
}).strict();
const studentRosterLoginSchema = z.object({
  name: z.string().trim().min(1).max(100),
  enrollmentNo: z.string().trim().min(1).max(30)
}).strict();
const emailSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict();
const loginPinSchema = z.string().trim().min(4, 'Enter a PIN with at least four characters').max(64, 'PIN cannot exceed 64 characters');
const hodQuickLoginSchema = emailSchema.extend({ pin: loginPinSchema }).strict();
const facultyQuickLoginSchema = emailSchema.extend({ pin: loginPinSchema }).strict();
const passwordResetRequestSchema = z.object({ identifier: z.string().trim().min(3).max(100) }).strict();
const registrationSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(254),
  password: passwordSchema,
  phone: phoneNumberSchema,
  instId: z.string().trim().min(1).max(30).optional(),
  rollNo: z.string().trim().min(1).max(30),
  branch: z.string().trim().min(1).max(40),
  campus: z.enum(['BIRT', 'BIRTS', 'BIST']),
  attendanceSection: z.enum(['Birt', 'Birts']).optional(),
  department: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid department'),
  semester: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid semester'),
  section: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid class')
}).strict().superRefine((data, ctx) => {
  if (['BIRT', 'BIRTS'].includes(data.campus) && !data.attendanceSection) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['attendanceSection'], message: 'Select an attendance section.' });
  }
  if (data.campus === 'BIST' && data.attendanceSection) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['attendanceSection'], message: 'Attendance section is not required for this college.' });
  }
});
const otpSchema = emailSchema.extend({ otp: z.string().regex(/^\d{6}$/, 'Enter the six-digit verification code') }).strict();
const passwordResetSchema = z.object({
  identifier: z.string().trim().min(3).max(100),
  otp: z.string().regex(/^\d{6}$/, 'Enter the six-digit verification code'),
  password: passwordSchema,
  confirmPassword: passwordSchema
}).strict().refine(data => data.password === data.confirmPassword, {
  message: 'Passwords do not match',
  path: ['confirmPassword']
});
const staffRegistrationSchema = z.object({
  name: z.string().trim().min(1).max(100),
  instId: z.string().trim().min(1).max(30),
  department: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid department'),
  campus: z.enum(['BIRT', 'BIRTS', 'BIST']),
  phone: phoneNumberSchema,
  email: z.string().trim().toLowerCase().email().max(254),
  password: passwordSchema,
  confirmPassword: passwordSchema
}).strict().refine(data => data.password === data.confirmPassword, {
  message: 'Passwords do not match',
  path: ['confirmPassword']
});
const RESEND_DELAY_MS = 60_000;
const HOD_OTP_REQUEST_MESSAGE = 'If this email matches a HOD ID, a verification code has been sent or is already pending.';
const FACULTY_OTP_REQUEST_MESSAGE = 'If this email matches a Faculty ID, a verification code has been sent or is already pending.';

async function getHodLoginUser(hodId, email) {
  const department = await resolveHodDepartment(hodId, Department);
  const hodName = `${hodId.departmentName} HOD`.slice(0, 100);
  let user = await User.findOne({ hodId: hodId._id });
  if (user && (user.role !== 'hod' || !user.active)) {
    throw fail(403, 'This HOD account is inactive. Contact your college administrator.');
  }
  if (!user) {
    if (await User.exists({ $or: [{ email }, { instId: email }] })) {
      throw fail(409, 'This email is already assigned to another account. Contact your college administrator.');
    }
    try {
      user = await User.create({
        name: hodName,
        email,
        instId: email,
        hodId: hodId._id,
        passwordHash: await bcrypt.hash(crypto.randomBytes(48).toString('hex'), 12),
        role: 'hod',
        campus: hodId.campus,
        department: department._id,
        departmentName: hodId.departmentName,
        active: true
      });
    } catch (error) {
      if (error.code === 11000) throw fail(409, 'This HOD email is already assigned to another account. Contact your college administrator.');
      throw error;
    }
  } else {
    const changed = user.email !== email || user.instId !== email ||
      user.campus !== hodId.campus || String(user.department) !== String(department._id) ||
      user.departmentName !== hodId.departmentName;
    if (changed) {
      user.email = email;
      user.instId = email;
      user.campus = hodId.campus;
      user.department = department._id;
      user.departmentName = hodId.departmentName;
      user.name = hodName;
      user.tokenVersion += 1;
      await user.save();
    }
  }
  return user;
}

async function verifyLoginPin(Model, filter, pin, failureMessage, sort) {
  let query = Model.findOne(filter);
  if (sort) query = query.sort(sort);
  const account = await query.select('+pinHash +pinFailedAttempts +pinLockedUntil');
  const now = new Date();
  const pinMatches = await bcrypt.compare(pin, account?.pinHash || DUMMY);
  if (account?.pinLockedUntil && account.pinLockedUntil <= now) {
    await Model.updateOne(
      { _id: account._id, pinLockedUntil: { $lte: now } },
      { $set: { pinFailedAttempts: 0 }, $unset: { pinLockedUntil: 1 } }
    );
    account.pinFailedAttempts = 0;
    account.pinLockedUntil = undefined;
  }
  const locked = account?.pinLockedUntil && account.pinLockedUntil > now;
  if (!account || !account.pinHash || locked || !pinMatches) {
    if (account?.pinHash && !locked) {
      const failed = await Model.findByIdAndUpdate(
        account._id,
        { $inc: { pinFailedAttempts: 1 } },
        { new: true }
      ).select('+pinFailedAttempts');
      if (failed && failed.pinFailedAttempts >= 5) {
        await Model.updateOne(
          { _id: account._id },
          { $set: { pinLockedUntil: new Date(Date.now() + 15 * 60_000) } }
        );
      }
    }
    throw fail(401, failureMessage);
  }

  await Model.updateOne(
    { _id: account._id },
    { $set: { pinFailedAttempts: 0 }, $unset: { pinLockedUntil: 1 } }
  );
  return account;
}

async function getFacultyLoginUser(facultyId, email) {
  let user = await findFacultyIdUser(facultyId, {
    campus: facultyId.campus,
    department: facultyId.department
  });
  if (user && (user.role !== 'faculty' || !user.active
      || user.campus !== facultyId.campus
      || String(user.department) !== String(facultyId.department))) {
    throw fail(403, 'This faculty account is inactive or is not eligible for faculty login.');
  }
  const department = user ? null : await Department.findById(facultyId.department).select('name').lean();
  if (!user && !department) {
    throw fail(409, 'This Faculty ID cannot be linked to an account. Contact your HOD.');
  }
  if (!user) {
    await assertFacultyEmailAvailable(email);
    try {
      user = await User.create({
        name: facultyId.name,
        email,
        passwordHash: await bcrypt.hash(crypto.randomBytes(48).toString('hex'), 12),
        role: 'faculty',
        campus: facultyId.campus,
        department: facultyId.department,
        departmentName: department.name,
        phone: facultyId.mobile,
        active: true
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      user = await User.findOne({
        email,
        role: 'faculty',
        campus: facultyId.campus,
        department: facultyId.department
      });
      if (!user || !user.active) {
        throw fail(409, 'This email is already assigned to another account. Contact your HOD.');
      }
    }
  }
  await synchronizeFacultyIdUser(user, facultyId);
  if (String(facultyId.facultyUser || '') !== String(user._id)) {
    facultyId.facultyUser = user._id;
    await facultyId.save();
  }
  return user;
}

r.get('/register/options', ah(async (req, res) => {
  const campus = req.query.campus;
  if (campus && !['BIRT', 'BIRTS', 'BIST'].includes(campus)) throw fail(400, 'Select a valid college.');
  const [sections, semesters] = await Promise.all([
    campus
      ? Section.find({ campus }).select('department').populate('department', 'name code').lean()
      : Promise.resolve([]),
    Semester.find().select('name number').sort('number').lean()
  ]);
  const departments = uniqueUploadedDepartments(sections);
  res.json({ success: true, data: { departments, semesters } });
}));
r.get('/register/branches', ah(async (req, res) => {
  const query = z.object({
    campus: z.enum(['BIRT', 'BIRTS', 'BIST']),
    department: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid department')
  }).safeParse(req.query);
  if (!query.success) throw fail(400, 'Select a valid college and department.');
  const sections = await Section.find({ campus: query.data.campus, department: query.data.department })
    .select('branch')
    .lean();
  res.json({ success: true, data: uniqueUploadedBranches(sections) });
}));
r.get('/register/classes', ah(async (req, res) => {
  const query = z.object({
    campus: z.enum(['BIRT', 'BIRTS', 'BIST']),
    department: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid department'),
    semester: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid semester'),
    branch: z.string().trim().min(1).max(40)
  }).safeParse(req.query);
  if (!query.success) throw fail(400, 'Select a valid college, department, semester, and branch.');
  const sections = await Section.find({
    campus: query.data.campus,
    department: query.data.department,
    semester: query.data.semester
  })
    .select('name branch')
    .sort('name')
    .lean();
  const classes = sections.filter(section => !section.branch || branchMatches(section.branch, query.data.branch));
  res.json({ success: true, data: classes });
}));

async function deliverRegistrationOtp(challenge) {
  if (Date.now() - challenge.lastSentAt.getTime() < RESEND_DELAY_MS) throw fail(429, 'Wait one minute before requesting another code.');
  const otp = createOtp();
  challenge.otpHash = hashOtp(challenge.email, otp, process.env.JWT_SECRET);
  challenge.expiresAt = expiryDate();
  challenge.attempts = 0;
  challenge.lastSentAt = new Date();
  await challenge.save();
  try {
    await sendRegistrationOtp(challenge.email, challenge.name, otp, Number(process.env.OTP_EXPIRY_MINUTES || 10));
  } catch (error) {
    await RegistrationOtp.deleteOne({ _id: challenge._id });
    console.error('Registration OTP email delivery failed:', error.message);
    throw fail(503, 'Could not send the verification email. Please try again later.');
  }
}

r.post('/register/request-otp', registrationLimiter, validate(registrationSchema), ah(async (req, res) => {
  const { name, email, password, phone, instId, rollNo, branch, campus, department, semester, section } = req.body;
  const attendanceSection = attendanceSectionFromEnrollment(rollNo) || req.body.attendanceSection;
  if (await User.exists({ $or: [{ email }, ...(instId ? [{ instId }] : [])] })) throw fail(409, 'An account with this email or institution ID already exists.');
  if (!await Section.exists({ campus, department, branch: { $regex: `^${branch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, $options: 'i' } })) {
    throw fail(400, 'Select a branch uploaded for the selected college and department.');
  }
  const selectedClass = await Section.findOne({ _id: section, campus, department, semester }).select('_id branch').lean();
  if (!selectedClass || (selectedClass.branch && !branchMatches(selectedClass.branch, branch))) {
    throw fail(400, 'Choose a class matching the selected college, department, semester, and branch.');
  }
  const currentDate = new Date();
  const term = `${currentDate.getFullYear()}-${currentDate.getMonth() >= 6 ? 'ODD' : 'EVEN'}`;
  let challenge = await RegistrationOtp.findOne({ email });
  if (challenge && Date.now() - challenge.lastSentAt.getTime() < RESEND_DELAY_MS) throw fail(429, 'Wait one minute before requesting another code.');
  const now = new Date();
  const otp = createOtp();
  const challengeData = {
    name,
    email,
    phone,
    instId,
    rollNo,
    department,
    branch,
    campus,
    attendanceSection,
    role: 'student',
    semester,
    section: selectedClass._id,
    term,
    passwordHash: await bcrypt.hash(password, 12),
    otpHash: hashOtp(email, otp, process.env.JWT_SECRET),
    expiresAt: expiryDate(),
    attempts: 0,
    lastSentAt: now
  };
  challenge = await RegistrationOtp.findOneAndUpdate({ email }, challengeData, { upsert: true, new: true, runValidators: true });
  try {
    await sendRegistrationOtp(email, name, otp, Number(process.env.OTP_EXPIRY_MINUTES || 10));
  } catch (error) {
    await RegistrationOtp.deleteOne({ _id: challenge._id });
    console.error('Registration OTP email delivery failed:', error.message);
    throw fail(503, 'Could not send the verification email. Please try again later.');
  }
  res.json({ success: true, message: 'A verification code has been sent to your email.' });
}));

r.post('/register/resend-otp', registrationLimiter, validate(emailSchema), ah(async (req, res) => {
  const challenge = await RegistrationOtp.findOne({ email: req.body.email });
  if (!challenge || challenge.expiresAt <= new Date()) throw fail(400, 'Registration request expired. Start again.');
  await deliverRegistrationOtp(challenge);
  res.json({ success: true, data: { message: 'A new verification code has been sent to your email.' } });
}));

r.post('/register/verify-otp', verificationLimiter, validate(otpSchema), ah(async (req, res) => {
  const challenge = await RegistrationOtp.findOne({ email: req.body.email }).select('+passwordHash');
  if (!challenge || challenge.expiresAt <= new Date()) {
    if (challenge) await RegistrationOtp.deleteOne({ _id: challenge._id });
    throw fail(400, 'Registration request expired. Start again.');
  }
  if (challenge.role === 'hod') {
    await RegistrationOtp.deleteOne({ _id: challenge._id });
    throw fail(403, 'HOD registration is disabled.');
  }
  if (challenge.attempts >= 5) throw fail(429, 'Too many incorrect codes. Request a new code.');
  if (!matchesOtp(req.body.email, req.body.otp, challenge.otpHash, process.env.JWT_SECRET)) {
    await RegistrationOtp.updateOne({ _id: challenge._id, attempts: { $lt: 5 } }, { $inc: { attempts: 1 } });
    throw fail(400, 'Invalid verification code.');
  }
  const user = await User.create({
    name: challenge.name,
    email: challenge.email,
    instId: challenge.instId,
    rollNo: challenge.rollNo,
    department: challenge.department,
    branch: challenge.branch,
    campus: challenge.campus,
    attendanceSection: challenge.attendanceSection,
    phone: challenge.phone,
    semester: challenge.semester,
    section: challenge.section,
    term: challenge.term,
    passwordHash: challenge.passwordHash,
    role: challenge.role || 'student',
    approvalStatus: 'approved'
  });
  if (challenge.section && challenge.term) {
    try {
      await Enrollment.create({ student: user._id, section: challenge.section, term: challenge.term });
    } catch (error) {
      await User.deleteOne({ _id: user._id });
      throw error;
    }
  }
  await RegistrationOtp.deleteOne({ _id: challenge._id });
  setSession(res, user);
  req.user = user;
  audit(req, `${user.role}.register`, 'User', user._id, null, { email: user.email, role: user.role });
  res.status(201).json({ success: true, data: user.toSafe() });
}));

const requestStaffRegistrationOtp = role => ah(async (req, res) => {
  const { name, instId, department, campus, phone, email, password } = req.body;
  if (await User.exists({ $or: [{ email }, { instId }] })) {
    throw fail(409, 'An account with this email or employee ID already exists.');
  }
  if (!await Department.exists({ _id: department }) ||
      !await Section.exists({ campus, department })) {
    throw fail(400, 'Select a department uploaded for the selected college.');
  }
  const existingChallenge = await RegistrationOtp.findOne({ email });
  if (existingChallenge && Date.now() - existingChallenge.lastSentAt.getTime() < RESEND_DELAY_MS) {
    throw fail(429, 'Wait one minute before requesting another code.');
  }
  const otp = createOtp();
  const now = new Date();
  const challengeData = {
    name,
    email,
    instId,
    phone,
    department,
    campus,
    role,
    passwordHash: await bcrypt.hash(password, 12),
    otpHash: hashOtp(email, otp, process.env.JWT_SECRET),
    expiresAt: expiryDate(),
    attempts: 0,
    lastSentAt: now
  };
  const challenge = await RegistrationOtp.findOneAndUpdate(
    { email },
    challengeData,
    { upsert: true, new: true, runValidators: true }
  );
  try {
    await sendRegistrationOtp(email, name, otp, Number(process.env.OTP_EXPIRY_MINUTES || 10));
  } catch (error) {
    await RegistrationOtp.deleteOne({ _id: challenge._id });
    console.error('Staff registration OTP email delivery failed:', error.message);
    throw fail(503, 'Could not send the verification email. Please try again later.');
  }
  res.json({ success: true, data: { message: 'A verification code has been sent to your email.' } });
});

r.post('/register/faculty/request-otp', registrationLimiter, validate(staffRegistrationSchema), requestStaffRegistrationOtp('faculty'));

r.post('/hod/quick-login', hodQuickLoginLimiter, validate(hodQuickLoginSchema), ah(async (req, res) => {
  const { email, pin } = req.body;
  const hodId = await verifyLoginPin(HodId, { instId: email }, pin, 'Invalid HOD email or PIN.');
  const user = await getHodLoginUser(hodId, email);
  setSession(res, user);
  req.user = user;
  audit(req, 'hod.login', 'User', user._id, null, {
    hodId: String(hodId._id),
    campus: hodId.campus,
    departmentName: hodId.departmentName
  });
  res.json({ success: true, data: user.toSafe() });
}));

r.post('/hod/request-otp', hodLoginRequestLimiter, validate(emailSchema), ah(async (req, res) => {
  const email = req.body.email;
  const hodId = await HodId.findOne({ instId: email });
  if (!hodId) return res.json({ success: true, data: { message: HOD_OTP_REQUEST_MESSAGE } });

  const linkedUser = await User.findOne({ hodId: hodId._id, role: 'hod' }).select('active');
  if (linkedUser && !linkedUser.active) {
    return res.json({ success: true, data: { message: HOD_OTP_REQUEST_MESSAGE } });
  }
  const accountConflict = await User.exists({
    ...(linkedUser ? { _id: { $ne: linkedUser._id } } : {}),
    $or: [{ email }, { instId: email }]
  });
  if (accountConflict) return res.json({ success: true, data: { message: HOD_OTP_REQUEST_MESSAGE } });

  const existingChallenge = await HodLoginOtp.findOne({ hodId: hodId._id });
  if (existingChallenge && existingChallenge.email === email &&
      Date.now() - existingChallenge.lastSentAt.getTime() < RESEND_DELAY_MS) {
    return res.json({ success: true, data: { message: HOD_OTP_REQUEST_MESSAGE } });
  }

  const otp = createOtp();
  let challenge;
  try {
    challenge = await HodLoginOtp.findOneAndUpdate(
      { hodId: hodId._id },
      {
        hodId: hodId._id,
        email,
        otpHash: hashOtp(email, otp, process.env.JWT_SECRET),
        expiresAt: expiryDate(),
        attempts: 0,
        lastSentAt: new Date()
      },
      { upsert: true, new: true, runValidators: true }
    );
  } catch (error) {
    if (error.code === 11000) return res.json({ success: true, data: { message: HOD_OTP_REQUEST_MESSAGE } });
    throw error;
  }
  try {
    await sendHodLoginOtp(
      email,
      hodId.departmentName,
      hodId.campus,
      otp,
      Number(process.env.OTP_EXPIRY_MINUTES || 10)
    );
  } catch (error) {
    await HodLoginOtp.deleteOne({ _id: challenge._id, otpHash: challenge.otpHash });
    console.error('HOD login OTP email delivery failed:', error.message);
    throw fail(503, 'Could not send the verification email. Please try again later.');
  }
  res.json({ success: true, data: { message: HOD_OTP_REQUEST_MESSAGE } });
}));

r.post('/hod/verify-otp', hodLoginVerificationLimiter, validate(otpSchema), ah(async (req, res) => {
  const { email, otp } = req.body;
  const hodId = await HodId.findOne({ instId: email });
  const invalidMessage = 'The verification code is invalid or expired. Request a new code.';
  if (!hodId) throw fail(400, invalidMessage);

  const challenge = await HodLoginOtp.findOne({ hodId: hodId._id, email });
  if (!challenge || challenge.expiresAt <= new Date() || challenge.attempts >= 5) {
    if (challenge && challenge.expiresAt <= new Date()) {
      await HodLoginOtp.deleteOne({ _id: challenge._id });
    }
    throw fail(400, invalidMessage);
  }
  if (!matchesOtp(email, otp, challenge.otpHash, process.env.JWT_SECRET)) {
    await HodLoginOtp.updateOne({ _id: challenge._id, attempts: { $lt: 5 } }, { $inc: { attempts: 1 } });
    throw fail(400, invalidMessage);
  }

  const department = await resolveHodDepartment(hodId, Department);
  const consumed = await HodLoginOtp.findOneAndDelete({
    _id: challenge._id,
    hodId: hodId._id,
    email,
    otpHash: challenge.otpHash,
    expiresAt: { $gt: new Date() },
    attempts: { $lt: 5 }
  });
  if (!consumed) throw fail(400, invalidMessage);

  const hodName = `${hodId.departmentName} HOD`.slice(0, 100);
  let user = await User.findOne({ hodId: hodId._id });
  if (user && (user.role !== 'hod' || !user.active)) {
    throw fail(403, 'This HOD account is inactive. Contact your college administrator.');
  }
  if (!user) {
    if (await User.exists({ $or: [{ email }, { instId: email }] })) {
      throw fail(409, 'This email is already assigned to another account. Contact your college administrator.');
    }
    try {
      user = await User.create({
        name: hodName,
        email,
        instId: email,
        hodId: hodId._id,
        passwordHash: await bcrypt.hash(crypto.randomBytes(48).toString('hex'), 12),
        role: 'hod',
        campus: hodId.campus,
        department: department._id,
        departmentName: hodId.departmentName,
        active: true
      });
    } catch (error) {
      if (error.code === 11000) throw fail(409, 'This HOD email is already assigned. Contact your college administrator.');
      throw error;
    }
  } else {
    const changed = user.email !== email || user.instId !== email ||
      user.campus !== hodId.campus || String(user.department) !== String(department._id) ||
      user.departmentName !== hodId.departmentName;
    if (changed) {
      user.email = email;
      user.instId = email;
      user.campus = hodId.campus;
      user.department = department._id;
      user.departmentName = hodId.departmentName;
      user.name = hodName;
      user.tokenVersion += 1;
      await user.save();
    }
  }

  setSession(res, user);
  req.user = user;
  audit(req, 'hod.login', 'User', user._id, null, {
    hodId: String(hodId._id),
    campus: hodId.campus,
    departmentName: hodId.departmentName
  });
  res.json({ success: true, data: user.toSafe() });
}));

r.post('/faculty/quick-login', facultyQuickLoginLimiter, validate(facultyQuickLoginSchema), ah(async (req, res) => {
  const { email, pin } = req.body;
  const facultyId = await verifyLoginPin(
    HodFacultyId,
    { email },
    pin,
    'Invalid faculty email or PIN.',
    { createdAt: 1, _id: 1 }
  );
  const user = await getFacultyLoginUser(facultyId, email);
  setSession(res, user);
  req.user = user;
  audit(req, 'faculty.login', 'User', user._id, null, {
    facultyId: String(facultyId._id),
    campus: facultyId.campus,
    department: String(facultyId.department)
  });
  res.json({ success: true, data: user.toSafe() });
}));

r.post('/faculty/request-otp', facultyLoginRequestLimiter, validate(emailSchema), ah(async (req, res) => {
  const { email } = req.body;
  const facultyId = await HodFacultyId.findOne({ email }).sort({ createdAt: 1, _id: 1 });
  if (!facultyId) return res.json({ success: true, data: { message: FACULTY_OTP_REQUEST_MESSAGE } });

  const existingUser = await User.findOne({ $or: [{ email }, { instId: email }] }).select('name email role active').lean();
  if (existingUser && (existingUser.role !== 'faculty' || !existingUser.active || existingUser.email !== email)) {
    return res.json({ success: true, data: { message: FACULTY_OTP_REQUEST_MESSAGE } });
  }
  const existingChallenge = await FacultyLoginOtp.findOne({ facultyId: facultyId._id });
  if (existingChallenge && existingChallenge.email === email &&
      Date.now() - existingChallenge.lastSentAt.getTime() < RESEND_DELAY_MS) {
    return res.json({ success: true, data: { message: FACULTY_OTP_REQUEST_MESSAGE } });
  }

  const otp = createOtp();
  let challenge;
  try {
    challenge = await FacultyLoginOtp.findOneAndUpdate(
      { facultyId: facultyId._id },
      {
        facultyId: facultyId._id,
        email,
        otpHash: hashOtp(email, otp, process.env.JWT_SECRET),
        expiresAt: expiryDate(),
        attempts: 0,
        lastSentAt: new Date()
      },
      { upsert: true, new: true, runValidators: true }
    );
  } catch (error) {
    if (error.code === 11000) return res.json({ success: true, data: { message: FACULTY_OTP_REQUEST_MESSAGE } });
    throw error;
  }
  try {
    await sendFacultyLoginOtp(
      email,
      facultyId.name,
      facultyId.campus,
      otp,
      Number(process.env.OTP_EXPIRY_MINUTES || 10)
    );
  } catch (error) {
    await FacultyLoginOtp.deleteOne({ _id: challenge._id, otpHash: challenge.otpHash });
    console.error('Faculty login OTP email delivery failed:', error.message);
    throw fail(503, 'Could not send the verification email. Please try again later.');
  }
  res.json({ success: true, data: { message: FACULTY_OTP_REQUEST_MESSAGE } });
}));

r.post('/faculty/verify-otp', facultyLoginVerificationLimiter, validate(otpSchema), ah(async (req, res) => {
  const { email, otp } = req.body;
  const invalidMessage = 'The verification code is invalid or expired. Request a new code.';
  const challenge = await FacultyLoginOtp.findOne({ email });
  if (!challenge || challenge.expiresAt <= new Date() || challenge.attempts >= 5) {
    if (challenge && challenge.expiresAt <= new Date()) {
      await FacultyLoginOtp.deleteOne({ _id: challenge._id });
    }
    throw fail(400, invalidMessage);
  }
  const facultyId = await HodFacultyId.findOne({ _id: challenge.facultyId, email });
  if (!facultyId) throw fail(400, invalidMessage);
  if (!matchesOtp(email, otp, challenge.otpHash, process.env.JWT_SECRET)) {
    await FacultyLoginOtp.updateOne({ _id: challenge._id, attempts: { $lt: 5 } }, { $inc: { attempts: 1 } });
    throw fail(400, invalidMessage);
  }

  const user = await findFacultyIdUser(facultyId, {
    campus: facultyId.campus,
    department: facultyId.department
  });
  if (user && (user.role !== 'faculty' || !user.active)) {
    throw fail(403, 'This faculty account is inactive or is not eligible for faculty login.');
  }
  const department = user ? null : await Department.findById(facultyId.department).select('name').lean();
  if (!user && !department) {
    throw fail(409, 'This Faculty ID cannot be linked to an account. Contact your HOD.');
  }
  await assertFacultyEmailAvailable(email, user?._id, {
    campus: facultyId.campus,
    department: facultyId.department
  });
  const consumed = await FacultyLoginOtp.findOneAndDelete({
    _id: challenge._id,
    facultyId: facultyId._id,
    email,
    otpHash: challenge.otpHash,
    expiresAt: { $gt: new Date() },
    attempts: { $lt: 5 }
  });
  if (!consumed) throw fail(400, invalidMessage);

  const loginUser = await getFacultyLoginUser(facultyId, email);
  setSession(res, loginUser);
  req.user = loginUser;
  audit(req, 'faculty.login', 'User', loginUser._id, null, {
    facultyId: String(facultyId._id),
    campus: facultyId.campus,
    department: String(facultyId.department)
  });
  res.json({ success: true, data: loginUser.toSafe() });
}));

r.post('/password/request-reset', passwordResetRequestLimiter, validate(passwordResetRequestSchema), ah(async (req, res) => {
  const identifier = req.body.identifier.toLowerCase();
  const user = await User.findOne({
    $or: [{ email: identifier }, { instId: identifier }]
  }).select('name email active').lean();
  if (!user) return res.json({
    success: true,
    data: { canReset: false, message: 'Your account has not been created. Please create an account first.' }
  });
  if (user.active === false) return res.json({
    success: true,
    data: { canReset: false, message: 'This account is inactive. Please contact your college administrator.' }
  });
  const email = user.email;
  const message = 'A password reset code has been sent to your registered email.';

  let challenge = await PasswordResetOtp.findOne({ email });
  if (challenge && Date.now() - challenge.lastSentAt.getTime() < RESEND_DELAY_MS) {
    return res.json({ success: true, data: { canReset: true, message } });
  }
  const otp = createOtp();
  const now = new Date();
  challenge = await PasswordResetOtp.findOneAndUpdate(
    { email },
    {
      email,
      otpHash: hashOtp(email, otp, process.env.JWT_SECRET),
      expiresAt: expiryDate(),
      attempts: 0,
      lastSentAt: now
    },
    { upsert: true, new: true, runValidators: true }
  );
  try {
    await sendPasswordResetOtp(email, user.name, otp, Number(process.env.OTP_EXPIRY_MINUTES || 10));
  } catch (error) {
    await PasswordResetOtp.deleteOne({ _id: challenge._id });
    console.error('Password reset OTP email delivery failed:', error.message);
    throw fail(503, 'Could not send the verification email. Please try again later.');
  }
  res.json({ success: true, data: { canReset: true, message } });
}));

r.post('/password/reset', verificationLimiter, validate(passwordResetSchema), ah(async (req, res) => {
  const { identifier, otp, password } = req.body;
  const user = await User.findOne({
    active: true,
    $or: [{ email: identifier.toLowerCase() }, { instId: identifier.toLowerCase() }]
  }).select('_id email');
  if (!user) throw fail(400, 'The verification code is invalid or expired. Request a new code.');
  const email = user.email;
  const challenge = await PasswordResetOtp.findOne({ email });
  if (!challenge || challenge.expiresAt <= new Date() || challenge.attempts >= 5) {
    throw fail(400, 'The verification code is invalid or expired. Request a new code.');
  }
  if (!matchesOtp(email, otp, challenge.otpHash, process.env.JWT_SECRET)) {
    await PasswordResetOtp.updateOne(
      { _id: challenge._id, attempts: { $lt: 5 } },
      { $inc: { attempts: 1 } }
    );
    throw fail(400, 'The verification code is invalid or expired. Request a new code.');
  }

  const consumed = await PasswordResetOtp.findOneAndDelete({
    _id: challenge._id,
    otpHash: challenge.otpHash,
    expiresAt: { $gt: new Date() },
    attempts: { $lt: 5 }
  });
  if (!consumed) throw fail(400, 'The verification code is invalid or expired. Request a new code.');

  const updatedUser = await User.findOneAndUpdate(
    { _id: user._id, active: true },
    {
      $set: { passwordHash: await bcrypt.hash(password, 12), failedLogins: 0 },
      $inc: { tokenVersion: 1 },
      $unset: { lockUntil: 1 }
    },
    { new: true }
  );
  if (!updatedUser) throw fail(400, 'The verification code is invalid or expired. Request a new code.');
  audit(req, 'password.reset', 'User', updatedUser._id);
  res.json({ success: true, data: { message: 'Password reset. Please sign in with your new password.' } });
}));

r.post('/login', limiter, validate(schema), ah(async (req, res) => {
  const id = req.body.identifier.toLowerCase();
  const u = await User.findOne({ $or: [{ email: id }, { instId: id }] }).select('+passwordHash');
  if (u && u.role === 'admin' && !req.body.campus) throw fail(400, 'Select a campus before signing in.');
  if (u && u.role === 'admin' && req.body.campus && u.campus && u.campus !== req.body.campus) {
    throw fail(401, 'Invalid credentials for the selected campus');
  }
  const ok = await bcrypt.compare(req.body.password, u ? u.passwordHash : DUMMY); // constant-time-ish: always hash
  if (u && u.lockUntil && u.lockUntil > new Date()) throw fail(423, 'Account temporarily locked. Try again in 15 minutes.');
  if (!u || !ok) {
    if (u) { u.failedLogins += 1; if (u.failedLogins >= 5) { u.lockUntil = new Date(Date.now() + 15 * 60000); u.failedLogins = 0; } await u.save(); }
    throw fail(401, 'Invalid credentials');
  }
  if (!u.active) {
    if (u.deactivationNotice) throw fail(403, u.deactivationNotice);
    throw fail(401, 'Invalid credentials');
  }
  if (u.role === 'admin' && !u.campus) u.campus = req.body.campus;
  u.failedLogins = 0; u.lockUntil = null; await u.save();
  setSession(res, u); req.user = u; audit(req, 'login', 'User', u._id);
  res.json({ success: true, data: u.toSafe() });
}));
r.post('/student-roster-login', studentRosterLoginLimiter, validate(studentRosterLoginSchema), ah(async (req, res) => {
  await backfillHodFileCampuses();
  const requestedName = normalizeRosterValue(req.body.name);
  const requestedEnrollment = normalizeRosterValue(req.body.enrollmentNo);
  const rosterFiles = HodFileUpload.find({
    kind: 'student-list',
    campus: { $in: ['BIRT', 'BIRTS', 'BIST'] },
    department: { $exists: true, $ne: null }
  }).select('fileName content campus department').sort('-createdAt').cursor();
  const matches = [];
  for await (const file of rosterFiles) {
    try {
      const roster = parseStudentRosterFile(file);
      if (!roster.batch) continue;
      for (const entry of roster.entries) {
        if (entry.normalizedName === requestedName && entry.normalizedEnrollment === requestedEnrollment) {
          matches.push({ campus: file.campus, department: file.department, name: entry.name, enrollmentNo: entry.enrollmentNo, batch: roster.batch });
        }
      }
    } catch (error) {
      if (error.status !== 400) throw error;
      console.warn(`Skipping unreadable student roster "${file.fileName}" during student sign-in: ${error.message}`);
    }
  }
  if (!matches.length) throw fail(401, 'Name and enrollment number were not found in an uploaded student list.');

  const scopes = new Map(matches.map(match => [`${match.campus}:${String(match.department)}`, match]));
  if (scopes.size !== 1) throw fail(409, 'This student matches multiple college or department lists. Contact your HOD.');
  const { campus, department, name, enrollmentNo } = matches[0];
  const attendanceSection = attendanceSectionFromEnrollment(enrollmentNo);
  const studentBatches = [...new Set(matches.map(match => match.batch))];
  const enrollmentVariants = [...new Set([
    req.body.enrollmentNo.trim(),
    requestedEnrollment,
    enrollmentNo,
    normalizeRosterValue(enrollmentNo)
  ])];
  const enrollmentPatterns = enrollmentVariants.map(value => new RegExp(`^${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'));
  const existingUserFilter = {
    role: 'student',
    campus,
    department,
    $or: [
      ...enrollmentPatterns.map(pattern => ({ instId: pattern })),
      ...enrollmentPatterns.map(pattern => ({ rollNo: pattern }))
    ]
  };
  const existingUsers = await User.find(existingUserFilter).limit(2);
  if (existingUsers.length > 1) throw fail(409, 'This enrollment number matches multiple student accounts. Contact your HOD.');
  let user = existingUsers[0];
  if (user && normalizeRosterValue(user.name) !== requestedName) {
    if (user.rosterBased) user.name = name;
    else throw fail(401, 'Name and enrollment number were not found in an uploaded student list.');
  }
  if (user && !user.active) {
    if (user.deactivationNotice) throw fail(403, user.deactivationNotice);
    throw fail(401, 'Name and enrollment number were not found in an uploaded student list.');
  }
  if (!user) {
    const identity = crypto.createHash('sha256')
      .update(`${campus}:${String(department)}:${requestedEnrollment}`)
      .digest('hex');
    try {
      user = await User.create({
        name,
        email: `roster-${identity}@students.invalid`,
        passwordHash: await bcrypt.hash(crypto.randomBytes(48).toString('hex'), 12),
        role: 'student',
        campus,
        attendanceSection,
        department,
        rollNo: enrollmentNo,
        rosterBased: true,
        studentBatches
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const racedUsers = await User.find(existingUserFilter).limit(2);
      if (racedUsers.length !== 1) throw error;
      user = racedUsers[0];
      if (normalizeRosterValue(user.name) !== requestedName && !user.rosterBased) {
        throw fail(401, 'Name and enrollment number were not found in an uploaded student list.');
      }
      if (user.rosterBased) user.name = name;
    }
  }
  user.studentBatches = studentBatches;
  if (attendanceSection) user.attendanceSection = attendanceSection;
  await user.save();
  setSession(res, user); req.user = user; audit(req, 'login', 'User', user._id);
  res.json({ success: true, data: user.toSafe() });
}));
r.post('/logout', authenticate, ah(async (req, res) => { req.user.tokenVersion += 1; await req.user.save(); clearSession(res); res.json({ success: true }); }));
r.get('/me', authenticate, ah(async (req, res) => { await req.user.populate('department', 'name code'); res.json({ success: true, data: req.user.toSafe() }); }));
module.exports = r;

const r = require('express').Router(), bcrypt = require('bcrypt'), { z } = require('zod'), User = require('../models/User');
const { authenticate, clearSession } = require('../middleware/authenticate'), validate = require('../middleware/validate'), { ah, fail, audit } = require('../utils/helpers');
const { passwordSchema } = require('../utils/password');
const Enrollment = require('../models/Enrollment');
r.use(authenticate);
r.get('/', ah(async (req, res) => {
  const user = await User.findById(req.user._id)
    .populate('department', 'name code')
    .populate('semester', 'name number');
  const enrollment = user.role === 'student'
    ? await Enrollment.findOne({ student: user._id }).sort('-createdAt')
      .populate({ path: 'section', populate: [{ path: 'department', select: 'name code' }, { path: 'semester', select: 'name number' }] })
    : null;
  res.json({ success: true, data: {
    ...user.toSafe(),
    department: user.department,
    semester: enrollment?.section?.semester || user.semester,
    section: enrollment?.section || null
  } });
}));
const pw = z.object({ current: z.string().min(1).max(128), next: passwordSchema }).strict();
r.patch('/password', validate(pw), ah(async (req, res) => {
  const u = await User.findById(req.user._id).select('+passwordHash');
  if (!await bcrypt.compare(req.body.current, u.passwordHash)) throw fail(400, 'Current password is incorrect');
  u.passwordHash = await bcrypt.hash(req.body.next, 12); u.tokenVersion += 1; await u.save();
  audit(req, 'password.change', 'User', u._id); clearSession(res);
  res.json({ success: true, message: 'Password changed. Please sign in again.' });
}));
module.exports = r;

const m = require('mongoose'), R = (n, req = true) => ({ type: m.Schema.Types.ObjectId, ref: n, required: req });
const s = new m.Schema({
  student: R('User'),
  hod: R('User'),
  studentName: { type: String, required: true, trim: true, maxlength: 100 },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  enrollmentNumber: { type: String, required: true, trim: true, maxlength: 100 },
  semester: { type: String, required: true, trim: true, maxlength: 40 },
  description: { type: String, required: true, trim: true, maxlength: 5000 },
  readAt: { type: Date, default: null },
  status: { type: String, enum: ['pending', 'accepted', 'rejected'], default: 'pending' },
  lectureCount: { type: Number, min: 1, max: 10000 },
  reviewedAt: Date
}, { timestamps: true });
s.index({ hod: 1, createdAt: -1 });
s.index({ student: 1, status: 1 });
module.exports = m.model('StudentForm', s);

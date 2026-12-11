const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  campus: { type: String, enum: ['BIRT', 'BIRTS', 'BIST'], required: true, uppercase: true, trim: true },
  department: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true },
  facultyUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254 },
  mobile: { type: String, required: true, trim: true, match: /^\d{10}$/ },
  pinHash: { type: String, select: false },
  pinFailedAttempts: { type: Number, default: 0, select: false },
  pinLockedUntil: { type: Date, select: false }
}, { timestamps: true });

schema.index(
  { campus: 1, department: 1, email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } } }
);
schema.index(
  { campus: 1, department: 1, mobile: 1 },
  { unique: true, partialFilterExpression: { mobile: { $type: 'string' } } }
);
schema.index({ facultyUser: 1 }, { unique: true, sparse: true });
module.exports = mongoose.model('HodFacultyId', schema);

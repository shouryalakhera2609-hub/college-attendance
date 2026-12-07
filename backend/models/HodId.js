const m = require('mongoose');
module.exports = m.model('HodId', new m.Schema({
  campus: { type: String, enum: ['BIRT', 'BIRTS', 'BIST'], required: true, uppercase: true, trim: true },
  department: { type: m.Schema.Types.ObjectId, ref: 'Department' },
  departmentName: { type: String, required: true, trim: true, maxlength: 100 },
  instId: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 }
}, { timestamps: true }));

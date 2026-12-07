const crypto = require('node:crypto');
const { fail } = require('./helpers');

const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function findMatches(Department, departmentName) {
  return Department.find({
    $or: [
      { code: departmentName.toUpperCase() },
      { name: { $regex: `^${escaped(departmentName)}$`, $options: 'i' } }
    ]
  }).limit(2);
}

function departmentCode(departmentName, attempt) {
  const base = departmentName.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 12) || 'DEPT';
  if (attempt === 0) return base;
  const suffix = crypto.createHash('sha256')
    .update(`${departmentName.toLowerCase()}:${attempt}`)
    .digest('hex')
    .slice(0, 5)
    .toUpperCase();
  return `${base.slice(0, 7)}${suffix}`;
}

module.exports = async function resolveHodDepartment(hodId, Department) {
  if (hodId.department) {
    const assigned = await Department.findById(hodId.department);
    if (assigned) return assigned;
  }

  const departmentName = hodId.departmentName.trim();
  let matches = await findMatches(Department, departmentName);
  if (matches.length > 1) {
    throw fail(409, 'The HOD department matches multiple department records. Contact your college administrator.');
  }
  if (matches.length === 1) return matches[0];

  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      return await Department.create({
        name: departmentName,
        code: departmentCode(departmentName, attempt)
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      matches = await findMatches(Department, departmentName);
      if (matches.length > 1) {
        throw fail(409, 'The HOD department matches multiple department records. Contact your college administrator.');
      }
      if (matches.length === 1) return matches[0];
    }
  }

  throw fail(409, 'Could not create a unique department code. Contact your college administrator.');
};

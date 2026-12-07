const test = require('node:test');
const assert = require('node:assert/strict');
const resolveHodDepartment = require('../utils/hodDepartment');

function departmentModel(rows = []) {
  let nextId = 1;
  return {
    rows,
    findById: async id => rows.find(row => String(row._id) === String(id)) || null,
    find: filter => ({
      limit: async count => {
        const code = filter.$or.find(condition => condition.code)?.code;
        const name = filter.$or.find(condition => condition.name)?.name;
        const pattern = new RegExp(name.$regex, name.$options);
        return rows.filter(row => row.code === code || pattern.test(row.name)).slice(0, count);
      }
    }),
    create: async department => {
      if (rows.some(row => row.code === department.code)) {
        throw Object.assign(new Error('Duplicate department code'), { code: 11000 });
      }
      const saved = { _id: String(nextId++), ...department };
      rows.push(saved);
      return saved;
    }
  };
}

test('creates a department from the HOD ID name and reuses it on later logins', async () => {
  const Department = departmentModel();
  const hodId = { departmentName: 'Applied Science' };

  const created = await resolveHodDepartment(hodId, Department);
  const reused = await resolveHodDepartment(hodId, Department);

  assert.equal(created.name, 'Applied Science');
  assert.match(created.code, /^[A-Z0-9]{1,12}$/);
  assert.equal(reused._id, created._id);
  assert.equal(Department.rows.length, 1);
});

test('reuses an existing department by its case-insensitive name or code', async () => {
  const named = { _id: '1', name: 'Computer Science', code: 'CSE' };
  const coded = { _id: '2', name: 'Electrical', code: 'EEE' };
  const Department = departmentModel([named, coded]);

  assert.equal((await resolveHodDepartment({ departmentName: 'computer science' }, Department))._id, '1');
  assert.equal((await resolveHodDepartment({ departmentName: 'EEE' }, Department))._id, '2');
  assert.equal(Department.rows.length, 2);
});

test('uses a collision-resistant code when the generated department code is already taken', async () => {
  const Department = departmentModel([{ _id: '1', name: 'Other Department', code: 'COMPUTERSCIE' }]);

  const created = await resolveHodDepartment({ departmentName: 'Computer Science' }, Department);

  assert.equal(created.name, 'Computer Science');
  assert.notEqual(created.code, 'COMPUTERSCIE');
  assert.ok(created.code.length <= 12);
});

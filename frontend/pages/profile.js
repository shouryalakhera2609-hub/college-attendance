import { api } from '../js/api.js';
import { html } from '../js/utils.js';

export async function render(root) {
  const profile = await api('/profile');
  const idLabel = profile.role === 'student' ? 'Institution ID' : 'Employee ID';
  const rows = [
    ['Name', profile.name],
    ['Email', profile.email],
    [idLabel, profile.instId],
    ['Role', profile.role],
    ['College', profile.campus],
    ['Branch', profile.branch],
    ['Department', profile.department?.name],
    ['Roll no.', profile.rollNo],
    ['Phone', profile.phone],
    ['Semester', profile.semester?.name],
    ['Section', profile.section?.name]
  ].filter(row => row[1]);

  root.innerHTML = String(html`<div class="card profile">
    <div class="page-head"><div><h2>Profile</h2><p>Account details</p></div></div>
    <span class="avatar big">${profile.name?.[0] || '?'}</span>
    <dl>${rows.map(([key, value]) => html`<dt>${key}</dt><dd>${value}</dd>`)}</dl>
  </div>`);
}

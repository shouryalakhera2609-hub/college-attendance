import { api } from '../js/api.js';
import { html, fmtDate, qs } from '../js/utils.js';
import { table, statusBadge } from '../js/components.js';
export async function render(root) {
  const subs = (await api('/student/attendance')).subjects; let f = { page: 1 };
  const draw = async () => {
    const d = await api('/student/attendance/history?' + qs(f)); const box = root.querySelector('#res');
    box.innerHTML = String(html`<div class="card">${table([{ h: 'Date', v: r => fmtDate(r.date) }, { h: 'Subject', v: r => `${r.subject?.code} · ${r.subject?.name}` }, { h: 'Lecture', v: r => r.session?.period ?? '-' }, { h: 'Status', v: r => statusBadge(r.status) }], d.rows)}
      <div class="pager"><button class="btn sm" id="pv" ${d.page <= 1 ? 'disabled' : ''}>Previous</button><span>Page ${d.page} of ${d.pages || 1} · ${d.total} records</span><button class="btn sm" id="nx" ${d.page >= d.pages ? 'disabled' : ''}>Next</button></div></div>`);
    box.querySelector('#pv').onclick = () => { f.page--; draw(); }; box.querySelector('#nx').onclick = () => { f.page++; draw(); };
  };
  root.innerHTML = String(html`<form class="card filters" id="ff"><label>Subject<select name="subject"><option value="">All subjects</option>${subs.map(s => html`<option value="${s.id}">${s.code}</option>`)}</select></label><label>Status<select name="status"><option value="">All</option><option>present</option><option>absent</option><option>excused</option></select></label><label>From<input type="date" name="from"></label><label>To<input type="date" name="to"></label><button class="btn primary">Search</button></form><div id="res"></div>`);
  root.querySelector('#ff').onsubmit = e => { e.preventDefault(); f = { page: 1, ...Object.fromEntries(new FormData(e.target)) }; draw(); };
  draw();
}

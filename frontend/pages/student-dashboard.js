import { api } from '../js/api.js';
import { html, fmtDate } from '../js/utils.js';
import { table, statusBadge } from '../js/components.js';

const normalizeCode = code => String(code || '').replace(/[^a-z0-9]/gi, '').toLowerCase();

export async function render(root, { user }) {
  const d = await api('/student/dashboard'), o = d.overall, low = d.subjects.filter(s => s.low);
  const attendanceByCode = new Map(d.subjects.map(subject => [normalizeCode(subject.code), subject]));
  const listedCodes = new Set();
  const subjectRows = (d.uploadedSubjects || []).map(subject => {
    const key = normalizeCode(subject.code);
    listedCodes.add(key);
    const attendance = attendanceByCode.get(key);
    const present = attendance?.present || 0;
    const absent = attendance?.absent || 0;
    return {
      ...subject,
      attendance,
      present,
      absent,
      classCount: subject.totalClasses ?? attendance?.total ?? present + absent,
      percentage: attendance?.percentage ?? (present + absent ? Math.round(present / (present + absent) * 1000) / 10 : null)
    };
  });
  for (const attendance of d.subjects) {
    const key = normalizeCode(attendance.code);
    if (listedCodes.has(key)) continue;
    const present = attendance.present || 0;
    const absent = attendance.absent || 0;
    subjectRows.push({
      code: attendance.code,
      name: attendance.name || '',
      attendance,
      present,
      absent,
      classCount: attendance.total ?? present + absent,
      percentage: attendance.percentage ?? (present + absent ? Math.round(present / (present + absent) * 1000) / 10 : null)
    });
  }
  const isTraining = subject => subject.trainingLecture === true || subject.attendance?.trainingLecture === true;
  subjectRows.sort((a, b) => Number(isTraining(a)) - Number(isTraining(b)) || a.code.localeCompare(b.code));
  const attendanceTotals = rows => rows.reduce((totals, subject) => ({
    present: totals.present + subject.present,
    absent: totals.absent + subject.absent
  }), { present: 0, absent: 0 });
  const departmentTotals = attendanceTotals(subjectRows.filter(subject => !isTraining(subject)));
  const trainingTotals = attendanceTotals(subjectRows.filter(isTraining));
  const attendancePercentage = totals => totals.present + totals.absent
    ? Math.round(totals.present / (totals.present + totals.absent) * 1000) / 10
    : null;
  const departmentPercentage = attendancePercentage(departmentTotals);
  const trainingPercentage = attendancePercentage(trainingTotals);
  const attendanceFilter = (label, value, status) => html`<button type="button" class="student-sheet-filter attendance-filter" data-status="${status}" aria-pressed="false">${label}: ${value}</button>`;
  root.innerHTML = String(html`<h2>Hello, ${user.name.split(' ')[0]}</h2>
  <div class="card student-attendance-sheet">
    <div class="student-sheet-summary">
      <p><strong>Total attendance :</strong> <b>${o.percentage == null ? '-' : o.percentage + '%'}</b></p>
      <p><strong>Department attendance :</strong> <b>${departmentPercentage == null ? '-' : departmentPercentage + '%'}</b></p>
      <p><strong>Training lecture attendance :</strong> <b>${trainingPercentage == null ? '-' : trainingPercentage + '%'}</b></p>
      <p><strong>Other attendance :</strong> <b>${d.otherAttendance || 0} lectures</b></p>
      <small>${o.present} / ${o.total} classes attended · Minimum required: ${d.threshold}%</small>
      <div class="student-sheet-filters">${attendanceFilter('Present', o.present, 'present')}${attendanceFilter('Absent', o.absent, 'absent')}</div>
    </div>
    <h3 class="student-sheet-title">Attendance Records Subject Wise</h3>
    <div class="student-subject-sheet">${subjectRows.length ? table([
      { h: 'Subject Name', v: subject => html`<a href="#/student/subject?code=${encodeURIComponent(subject.code)}">${subject.name || subject.code}</a>` },
      { h: 'Total Class Held', v: subject => subject.classCount },
      { h: 'Present Count', v: subject => subject.present },
      { h: 'Absent Count', v: subject => subject.absent },
      { h: 'Average Attendance', v: subject => subject.percentage == null ? '-' : subject.percentage + '%' }
    ], subjectRows) : html`<div class="empty"><strong>No matching subject list found</strong><p>Subjects for your department and assigned batches will appear here.</p></div>`}</div>
  </div>
  ${low.map(s => html`<div class="alert bad">${s.code} is at ${s.percentage}%, below the ${d.threshold}% minimum.</div>`)}
  <div class="card"><div class="attendance-history-heading"><h3 id="recent-heading">Recent attendance</h3><button type="button" class="btn sm" id="clear-attendance-filter" hidden>Clear filter</button></div><input class="attendance-history-search" id="recent-search" type="search" aria-label="Search recent attendance by date or subject code" placeholder="Search by date or subject code"><div id="recent-records"></div></div>`);
  let activeFilter = null;
  const recentTable = [{ h: 'Date', v: r => fmtDate(r.date) }, { h: 'Subject', v: r => r.subject?.code }, { h: 'Lecture', v: r => r.session?.period ?? r.lectureNo ?? '-' }, { h: 'Status', v: r => statusBadge(r.status) }];
  const drawRecent = () => {
    const search = root.querySelector('#recent-search').value.trim().toLowerCase();
    const records = d.recent.filter(record => {
      if (activeFilter && record.status !== activeFilter) return false;
      if (!search) return true;
      const date = new Date(record.date);
      const isoDate = Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
      return String(record.subject?.code || '').toLowerCase().includes(search)
        || isoDate.includes(search)
        || fmtDate(record.date).toLowerCase().includes(search);
    });
    root.querySelector('#recent-heading').textContent = activeFilter ? `Recent attendance · ${activeFilter}` : 'Recent attendance';
    root.querySelector('#clear-attendance-filter').hidden = !activeFilter;
    root.querySelector('#recent-records').innerHTML = String(table(recentTable, records, search ? 'No recent attendance matches your search.' : activeFilter ? `No ${activeFilter} records in recent attendance.` : 'No recent attendance records.'));
    root.querySelectorAll('.attendance-filter').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.status === activeFilter)));
  };
  root.querySelector('#recent-search').oninput = drawRecent;
  root.querySelectorAll('.attendance-filter').forEach(button => {
    button.onclick = () => {
      activeFilter = activeFilter === button.dataset.status ? null : button.dataset.status;
      drawRecent();
    };
  });
  root.querySelector('#clear-attendance-filter').onclick = () => {
    activeFilter = null;
    drawRecent();
  };
  drawRecent();
}

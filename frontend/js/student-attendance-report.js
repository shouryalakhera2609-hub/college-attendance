import { html, fmtDate } from './utils.js';
import { table, statusBadge } from './components.js';

const normalizeCode = code => String(code || '').replace(/[^a-z0-9]/gi, '').toLowerCase();

export const studentAttendanceReport = (student, subjects, threshold) => {
  const studentSubjects = subjects.map(subject => {
    const code = normalizeCode(subject.code);
    const present = student.attendedBySubject?.[code] || 0;
    const absent = student.absentBySubject?.[code] || 0;
    const total = present + absent;
    return {
      ...subject,
      present,
      absent,
      percentage: total ? Math.round(present / total * 1000) / 10 : null
    };
  });
  const totals = rows => rows.reduce((value, subject) => ({
    present: value.present + subject.present,
    absent: value.absent + subject.absent
  }), { present: 0, absent: 0 });
  const percentage = value => value.present + value.absent
    ? Math.round(value.present / (value.present + value.absent) * 1000) / 10
    : null;
  const departmentAttendance = totals(studentSubjects.filter(subject => !subject.trainingLecture));
  const trainingAttendance = totals(studentSubjects.filter(subject => subject.trainingLecture));
  return html`<article class="hod-student-report student-attendance-sheet" data-name="${student.name}" data-roll="${student.rollNo || ''}">
    <h3 class="hod-student-report-name">${student.name} <small>Roll no.: ${student.rollNo || '-'}</small></h3>
    <div class="student-sheet-summary">
      <p><strong>Total attendance :</strong> <b>${student.averageAttendance == null ? '-' : student.averageAttendance + '%'}</b></p>
      <p><strong>Department attendance :</strong> <b>${percentage(departmentAttendance) == null ? '-' : percentage(departmentAttendance) + '%'}</b></p>
      <p><strong>Training lecture attendance :</strong> <b>${percentage(trainingAttendance) == null ? '-' : percentage(trainingAttendance) + '%'}</b></p>
      <p><strong>Other attendance :</strong> <b>${student.otherAttendance || 0} lectures</b></p>
      <small>${student.totalAttended || 0} classes attended · Minimum required: ${threshold}%</small>
    </div>
    <h4 class="student-sheet-title">Attendance Records Subject Wise</h4>
    <div class="student-subject-sheet">${table([
      { h: 'Subject Name', v: subject => subject.name || subject.code },
      { h: 'Total Class Held', v: subject => subject.totalClasses || 0 },
      { h: 'Present Count', v: subject => subject.present },
      { h: 'Absent Count', v: subject => subject.absent },
      { h: 'Average Attendance', v: subject => subject.percentage == null ? '-' : subject.percentage + '%' }
    ], studentSubjects, 'No subjects found for this class.')}</div>
    ${student.recent ? html`<h4 class="student-sheet-title">Recent attendance</h4>${table([
      { h: 'Date', v: record => fmtDate(record.date) },
      { h: 'Subject', v: record => record.subject?.code || '-' },
      { h: 'Lecture', v: record => record.session?.period ?? record.lectureNo ?? '-' },
      { h: 'Status', v: record => statusBadge(record.status) }
    ], student.recent, 'No recent attendance records.')}` : ''}
  </article>`;
};

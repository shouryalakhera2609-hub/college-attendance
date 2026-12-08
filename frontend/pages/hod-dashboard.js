import { api } from '../js/api.js';
import { fmtDate, html } from '../js/utils.js';
import { modal, stat, bar, table, toast, pctClass, download } from '../js/components.js';
import { studentAttendanceReport } from '../js/student-attendance-report.js';

export async function render(root) {
  const draw = async () => {
    const d = await api('/hod/dashboard');
    if (location.hash.slice(1).split('?')[0] !== '/hod/dashboard') return;
    const departmentOverall = d.overall || null;
    const departmentPercentage = departmentOverall?.percentage ?? null;
    root.innerHTML = String(html`<div class="stats"><div class="stat ${pctClass(departmentPercentage, d.threshold)}" title="${departmentOverall?.total ? 'Present ÷ (Present + Absent) × 100; excused records are excluded.' : 'No attendance records available'}"><span>Department attendance</span><strong>${departmentPercentage == null ? '-' : departmentPercentage + '%'}</strong></div><button class="stat stat-link" id="hod-student-count" type="button" aria-expanded="false" aria-controls="hod-student-list"><span>Department students</span><strong>${d.students}</strong></button><button class="stat stat-link" id="hod-faculty-count" type="button" aria-expanded="false" aria-controls="hod-faculty-list"><span>Department faculty</span><strong>${d.faculty}</strong></button></div>
    <section class="card" id="hod-student-list" hidden aria-label="Department student list">
      <div class="page-head"><div><h3>Department Students</h3><p>Search by student name, roll number, or department.</p></div><button class="btn" id="download-hod-students" type="button" disabled>Download Student List</button></div>
      <div class="filters" aria-label="Filter by average attendance">
        <label>Average attendance below (%)<input id="hod-attendance-threshold" type="number" min="10" max="80" step="1" placeholder="Choose 10-80"></label>
        <button class="btn" id="hod-clear-attendance-filter" type="button" hidden>Show all</button>
      </div>
      <p class="muted">Students without attendance data are excluded from this filter.</p>
      <label class="hod-student-search">Search students<input id="hod-student-search" type="search" placeholder="Name, roll number or department"></label>
      <div id="hod-student-results"><div class="empty"><strong>Loading students...</strong></div></div>
    </section>
    <section class="card" id="hod-faculty-list" hidden aria-label="Department faculty list">
      <div class="page-head"><div><h3>Department Faculty</h3><p>Faculty in your department and college.</p></div></div>
      <div id="hod-faculty-results"><div class="empty"><strong>Loading faculty...</strong></div></div>
    </section>
    <div class="grid two hod-dashboard-actions"><button class="btn primary" id="hod-students" type="button">Student</button><button class="btn primary" id="hod-subject" type="button">Subject</button></div>
    <div class="grid two"><div class="card"><button class="class-attendance-toggle" id="toggle-class-attendance" type="button" aria-expanded="false" aria-controls="class-attendance-details"><h3>Batch wise attendance</h3><span data-toggle-label>Click to view</span></button><div id="class-attendance-details" hidden>
      <div class="filters"><label>From date<input id="class-attendance-from" type="date"></label><label>To date<input id="class-attendance-to" type="date"></label><label>Sort by attendance<select id="class-attendance-sort"><option value="asc">Low to high</option><option value="desc">High to low</option></select></label></div>
      <div id="class-attendance-list"></div>
      <div id="batch-master-sheet" hidden></div>
    </div></div>
    <div class="card"><button class="class-attendance-toggle" id="toggle-subject-attendance" type="button" aria-expanded="false" aria-controls="subject-attendance-details"><h3>Subject wise attendance</h3><span data-toggle-label>Click to view</span></button><div id="subject-attendance-details" hidden>
      <div class="filters" id="subject-attendance-filters"><label>From date<input id="subject-attendance-from" type="date"></label><label>To date<input id="subject-attendance-to" type="date"></label><label>Sort by attendance<select id="subject-attendance-sort"><option value="asc">Low to high</option><option value="desc">High to low</option></select></label></div>
      <div id="subject-attendance-list"></div>
      <div id="subject-master-sheet" hidden></div>
    </div></div></div>`);
    const studentList = root.querySelector('#hod-student-list');
    const studentResults = root.querySelector('#hod-student-results');
    const studentSearch = root.querySelector('#hod-student-search');
    const attendanceThreshold = root.querySelector('#hod-attendance-threshold');
    const clearAttendanceFilter = root.querySelector('#hod-clear-attendance-filter');
    const downloadStudentsButton = root.querySelector('#download-hod-students');
    let students = [];
    let visibleStudents = [];
    let studentsLoaded = false;
    let averageAttendanceThreshold = null;
    let studentAttendanceDetail = null;
    const renderStudents = () => {
      if (attendanceThreshold.value && !attendanceThreshold.validity.valid) {
        visibleStudents = [];
        downloadStudentsButton.disabled = true;
        studentResults.innerHTML = String(html`<p class="muted">Enter a whole number from 10 to 80.</p>`);
        clearAttendanceFilter.hidden = true;
        return;
      }
      const query = studentSearch.value.trim().toLowerCase();
      const attendanceMatches = students.filter(student =>
        averageAttendanceThreshold === null
          || (student.averageAttendance !== null && student.averageAttendance <= averageAttendanceThreshold)
      );
      const filtered = attendanceMatches.filter(student =>
        [student.name, student.rollNo, student.department?.name]
          .some(value => String(value || '').toLowerCase().includes(query))
      );
      visibleStudents = filtered;
      downloadStudentsButton.disabled = !studentsLoaded || visibleStudents.length === 0;
      const count = averageAttendanceThreshold === null
        ? `Showing ${filtered.length} of ${students.length} students`
        : `${attendanceMatches.length} students have average attendance at or below ${averageAttendanceThreshold}% · Showing ${filtered.length}`;
      if (studentAttendanceDetail) {
        studentResults.innerHTML = String(html`<button class="btn sm" id="hod-student-detail-back" type="button">← Back to students</button>${studentAttendanceReport(studentAttendanceDetail.student, studentAttendanceDetail.subjects, studentAttendanceDetail.threshold)}`);
        studentResults.querySelector('#hod-student-detail-back').onclick = () => {
          studentAttendanceDetail = null;
          renderStudents();
        };
        clearAttendanceFilter.hidden = averageAttendanceThreshold === null;
        return;
      }
      studentResults.innerHTML = String(html`<p class="muted">${count}</p>${table([
        { h: 'Roll no.', v: student => student.rollNo || '-' },
        { h: 'Name', v: student => html`<button class="student-name-link" type="button" data-hod-student-attendance="${student._id}">${student.name}</button>` },
        { h: 'Department', v: student => student.department?.name || '-' },
        { h: 'Average attendance', v: student => student.averageAttendance == null ? '-' : `${student.averageAttendance}%` },
        { h: 'Status', v: student => student.active ? 'Active' : 'Inactive' },
        { h: 'Action', v: student => html`<button class="btn sm ${student.active ? 'danger' : ''}" data-hod-student-status="${student._id}">${student.active ? 'Deactivate' : 'Activate'}</button>` }
      ], filtered, 'No students match your search.')}`);
      clearAttendanceFilter.hidden = averageAttendanceThreshold === null;
      studentResults.querySelectorAll('[data-hod-student-attendance]').forEach(button => {
        button.onclick = async () => {
          const student = students.find(row => row._id === button.dataset.hodStudentAttendance);
          if (!student) return;
          button.disabled = true;
          try {
            const result = await api(`/hod/students/${encodeURIComponent(student._id)}/attendance`);
            studentAttendanceDetail = result;
            renderStudents();
            studentResults.scrollIntoView({ behavior: 'smooth', block: 'start' });
          } catch (error) {
            toast(error.message, 'error');
            button.disabled = false;
          }
        };
      });
      studentResults.querySelectorAll('[data-hod-student-status]').forEach(button => {
        button.onclick = async () => {
          const student = students.find(row => row._id === button.dataset.hodStudentStatus);
          if (!student) return;
          const action = student.active ? 'deactivate' : 'activate';
          if (!confirm(`Are you sure you want to ${action} ${student.name}'s account?`)) return;
          button.disabled = true;
          try {
            await api(`/hod/students/${student._id}/status`, { method: 'PATCH', body: { active: !student.active } });
            toast(`Student account ${student.active ? 'deactivated' : 'activated'}`);
            students = await api('/hod/students');
            studentAttendanceDetail = null;
            renderStudents();
          } catch (error) {
            toast(error.message, 'error');
            button.disabled = false;
          }
        };
      });
    };
    downloadStudentsButton.onclick = () => {
      const csvCell = value => {
        let text = String(value ?? '');
        if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
        return `"${text.replace(/"/g, '""')}"`;
      };
      const rows = [
        ['Roll no.', 'Name', 'Department', 'Average attendance', 'Status'],
        ...visibleStudents.map(student => [
          student.rollNo || '',
          student.name || '',
          student.department?.name || '',
          student.averageAttendance == null ? '' : `${student.averageAttendance}%`,
          student.active ? 'Active' : 'Inactive'
        ])
      ];
      const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
      download(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }), 'department-students.csv');
    };
    attendanceThreshold.oninput = () => {
      averageAttendanceThreshold = attendanceThreshold.value
        ? Number(attendanceThreshold.value)
        : null;
      renderStudents();
    };
    clearAttendanceFilter.onclick = () => {
      averageAttendanceThreshold = null;
      attendanceThreshold.value = '';
      renderStudents();
    };
    studentSearch.oninput = renderStudents;
    root.querySelector('#hod-student-count').onclick = async event => {
      const button = event.currentTarget;
      const expanded = button.getAttribute('aria-expanded') !== 'true';
      button.setAttribute('aria-expanded', String(expanded));
      studentList.hidden = !expanded;
      if (!expanded) return;
      if (!studentsLoaded) {
        studentResults.innerHTML = '<div class="empty"><strong>Loading students...</strong></div>';
        try {
          students = await api('/hod/students');
          studentsLoaded = true;
          renderStudents();
        } catch (error) {
          studentResults.innerHTML = String(html`<div class="card error"><strong>Could not load students</strong><p>${error.message}</p></div>`);
          toast(error.message, 'error');
        }
      }
      studentList.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    const facultyList = root.querySelector('#hod-faculty-list');
    const facultyResults = root.querySelector('#hod-faculty-results');
    let facultyLoaded = false;
    let faculty = [];
    const renderFaculty = () => {
      facultyResults.innerHTML = String(html`${table([
        { h: 'Name', v: member => member.name },
        { h: 'Mobile number', v: member => member.phone || '-' },
        { h: 'Average attendance', v: member => member.averageAttendance == null ? '-' : `${member.averageAttendance}%` },
        { h: 'Status', v: member => member.active ? 'Active' : 'Inactive' },
        { h: 'Action', v: member => html`<button class="btn sm ${member.active ? 'danger' : ''}" data-hod-faculty-status="${member._id}">${member.active ? 'Deactivate' : 'Activate'}</button>` },
        { h: 'Subjects', v: member => html`<button class="btn sm primary" data-hod-faculty-subjects="${member._id}" type="button">View subjects</button>` }
      ], faculty, 'No faculty found in your department.')}`);
      facultyResults.querySelectorAll('[data-hod-faculty-subjects]').forEach(button => {
        button.onclick = () => {
          const member = faculty.find(row => row._id === button.dataset.hodFacultySubjects);
          if (!member) return;
          const subjects = member.subjects || [];
          const m = modal({
            title: `${member.name} - My Subjects`,
            body: html`<p class="muted">Saved by: <strong>${member.name}</strong> · Mobile: <strong>${member.phone || 'Not provided'}</strong></p>${subjects.length ? table([
              { h: 'Subject code', v: subject => subject.code || '-' },
              { h: 'Subject name', v: subject => subject.name || '-' },
              { h: 'College', v: subject => subject.campus || '-' },
              { h: 'Department', v: subject => subject.department || '-' },
              { h: 'Semester', v: subject => subject.semester || '-' },
              { h: 'Total days', v: subject => subject.totalDays || 0 },
              { h: 'Average attendance', v: subject => subject.averageAttendance == null ? '-' : `${subject.averageAttendance}%` }
            ], subjects, 'No subjects added yet.') : html`<div class="empty"><strong>No subjects added yet</strong></div>`}`
          });
          m.el.style.maxWidth = '1100px';
        };
      });
      facultyResults.querySelectorAll('[data-hod-faculty-status]').forEach(button => {
        button.onclick = async () => {
          const member = faculty.find(row => row._id === button.dataset.hodFacultyStatus);
          if (!member) return;
          const action = member.active ? 'deactivate' : 'activate';
          if (!confirm(`Are you sure you want to ${action} ${member.name}'s account?`)) return;
          button.disabled = true;
          try {
            await api(`/hod/faculty/${member._id}/status`, { method: 'PATCH', body: { active: !member.active } });
            toast(`Faculty account ${member.active ? 'deactivated' : 'activated'}`);
            faculty = await api('/hod/faculty');
            renderFaculty();
          } catch (error) {
            toast(error.message, 'error');
            button.disabled = false;
          }
        };
      });
    };
    root.querySelector('#hod-faculty-count').onclick = async event => {
      const button = event.currentTarget;
      const expanded = button.getAttribute('aria-expanded') !== 'true';
      button.setAttribute('aria-expanded', String(expanded));
      facultyList.hidden = !expanded;
      if (!expanded) return;
      if (!facultyLoaded) {
        facultyResults.innerHTML = '<div class="empty"><strong>Loading faculty...</strong></div>';
        try {
          faculty = await api('/hod/faculty');
          renderFaculty();
          facultyLoaded = true;
        } catch (error) {
          facultyResults.innerHTML = String(html`<div class="card error"><strong>Could not load faculty</strong><p>${error.message}</p></div>`);
          toast(error.message, 'error');
        }
      }
      facultyList.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    const classAttendanceToggle = root.querySelector('#toggle-class-attendance');
    const classAttendanceDetails = root.querySelector('#class-attendance-details');
    const subjectAttendanceToggle = root.querySelector('#toggle-subject-attendance');
    const subjectAttendanceDetails = root.querySelector('#subject-attendance-details');
    const bindAttendanceToggle = (button, details) => {
      button.onclick = () => {
        const expanded = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(expanded));
        details.hidden = !expanded;
        button.querySelector('[data-toggle-label]').textContent = expanded ? 'Hide details' : 'Click to view';
      };
    };
    bindAttendanceToggle(classAttendanceToggle, classAttendanceDetails);
    bindAttendanceToggle(subjectAttendanceToggle, subjectAttendanceDetails);
    const renderAttendanceList = ({ items, search, sort, target, searchableText, percentage, render }) => {
      const query = search?.value.trim().toLowerCase() || '';
      const direction = sort.value === 'desc' ? -1 : 1;
      const filtered = items.filter(item => searchableText(item).toLowerCase().includes(query));
      filtered.sort((left, right) => {
        const leftPercentage = percentage(left);
        const rightPercentage = percentage(right);
        if (leftPercentage == null) return rightPercentage == null ? 0 : 1;
        if (rightPercentage == null) return -1;
        return (leftPercentage - rightPercentage) * direction;
      });
      target.innerHTML = render(filtered);
    };
    const classAttendanceList = root.querySelector('#class-attendance-list');
    const batchMasterSheet = root.querySelector('#batch-master-sheet');
    const subjectAttendanceList = root.querySelector('#subject-attendance-list');
    const subjectMasterSheet = root.querySelector('#subject-master-sheet');
    const subjectAttendanceFilters = root.querySelector('#subject-attendance-filters');
    let batchAttendanceData = { batches: d.batches || [] };
    let subjectAttendanceData = d.batchSubjects || [];
    let batchRangeRequest = 0;
    let subjectRangeRequest = 0;
    let batchRangePending = false;
    let subjectRangePending = false;
    let batchRangeError = '';
    let subjectRangeError = '';
    let activeBatchSheet = null;
    let activeSubjectEdits = null;
    let activeSubjectSheetRangeLabel = '';
    const showBatchList = () => {
      batchMasterSheet.hidden = true;
      classAttendanceList.hidden = false;
    };
    const csvValue = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const downloadBatchSheet = () => {
      if (!activeBatchSheet) return;
      const subjects = activeBatchSheet.subjects || [];
      const rows = [
        ['Student name', 'Enrollment number', ...subjects.map(subject => `${subject.code} · ${subject.name} (${subject.totalDays} classes)`), 'Total classes', 'Total present', 'Overall attendance']
      ];
      for (const student of activeBatchSheet.students || []) {
        rows.push([
          student.name,
          student.enrollmentNo,
          ...subjects.map(subject => {
            const attendance = student.attendanceBySubject[subject.id];
            return attendance.percentage == null
              ? `0/${attendance.total} (-)`
              : `${attendance.present}/${attendance.total} (${attendance.percentage}%)`;
          }),
          student.totalClasses,
          student.totalPresent,
          student.percentage == null ? '-' : `${student.percentage}%`
        ]);
      }
      download(new Blob([rows.map(row => row.map(csvValue).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${activeBatchSheet.batch}-attendance-master-sheet.csv`);
    };
    const renderBatchSheet = (sheet, dateRangeLabel) => {
      activeBatchSheet = sheet;
      const subjects = sheet.subjects || [];
      const rows = sheet.students || [];
      const overall = sheet.overallAttendance || { present: 0, total: 0, percentage: null };
      batchMasterSheet.innerHTML = String(html`
        <div class="page-head batch-master-head"><div><h3>${sheet.batch} Attendance Master Sheet</h3><p class="muted">Each subject shows present classes out of total classes and the student’s attendance percentage.</p>${dateRangeLabel ? html`<p class="muted">${dateRangeLabel}</p>` : ''}</div><div class="batch-master-actions"><button class="btn" type="button" data-batch-master-download>Download CSV</button><button class="btn" type="button" data-batch-master-back>Back to batches</button></div></div>
        <div class="stat batch-master-summary class-total-attendance ${pctClass(overall.percentage, d.threshold)}"><span>Class total attendance · ${dateRangeLabel ? 'Selected dates' : 'All dates'}</span><strong>${overall.percentage == null ? '-' : `${overall.percentage}%`}</strong><small>${overall.present} / ${overall.total} present</small></div>
        ${table([
          { h: 'Student name', v: student => student.name },
          { h: 'Enrollment number', v: student => student.enrollmentNo || '-' },
          ...subjects.map(subject => ({
            h: `${subject.code} · ${subject.name} (${subject.totalDays})`,
            v: student => {
              const attendance = student.attendanceBySubject[subject.id];
              return attendance.percentage == null
                ? `0/${attendance.total} (-)`
                : `${attendance.present}/${attendance.total} (${attendance.percentage}%)`;
            }
          })),
          { h: 'Total classes', v: student => student.totalClasses },
          { h: 'Total present', v: student => student.totalPresent },
          { h: 'Overall attendance', v: student => student.percentage == null ? '-' : `${student.percentage}%` }
        ], rows, 'No students found for this batch.')}`);
      batchMasterSheet.hidden = false;
      classAttendanceList.hidden = true;
    };
    const openBatchSheet = async batch => {
      classAttendanceList.hidden = true;
      batchMasterSheet.hidden = false;
      batchMasterSheet.innerHTML = '<div class="empty"><strong>Loading attendance master sheet...</strong></div>';
      try {
        const fromDate = root.querySelector('#class-attendance-from').value;
        const toDate = root.querySelector('#class-attendance-to').value;
        const query = fromDate && toDate
          ? `?fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(toDate)}`
          : '';
        const rangeLabel = fromDate && toDate ? `Showing attendance from ${fmtDate(fromDate)} to ${fmtDate(toDate)}.` : '';
        renderBatchSheet(await api(`/hod/batches/${encodeURIComponent(batch)}/master-sheet${query}`), rangeLabel);
      } catch (error) {
        batchMasterSheet.innerHTML = String(html`<div class="card error"><div class="page-head"><h3>Could not load ${batch} master sheet</h3><button class="btn" type="button" data-batch-master-back>Back to batches</button></div><p>${error.message}</p></div>`);
        toast(error.message, 'error');
      }
    };
    classAttendanceList.addEventListener('click', event => {
      const button = event.target.closest('[data-batch-master]');
      if (button) openBatchSheet(button.dataset.batchMaster);
    });
    batchMasterSheet.addEventListener('click', event => {
      if (event.target.closest('[data-batch-master-back]')) showBatchList();
      if (event.target.closest('[data-batch-master-download]')) downloadBatchSheet();
    });
    const renderBatches = () => {
      const fromDate = root.querySelector('#class-attendance-from').value;
      const toDate = root.querySelector('#class-attendance-to').value;
      if ((fromDate || toDate) && (!fromDate || !toDate)) {
        classAttendanceList.innerHTML = String(html`<div class="empty"><strong>${batchRangeError || 'Select both dates to filter attendance.'}</strong></div>`);
        return;
      }
      if (fromDate && toDate && batchRangePending) {
        classAttendanceList.innerHTML = '<div class="empty"><strong>Loading attendance for this date range...</strong></div>';
        return;
      }
      if (batchRangeError) {
        classAttendanceList.innerHTML = String(html`<div class="card error"><strong>Could not load attendance for this date range</strong><p>${batchRangeError}</p></div>`);
        return;
      }
      renderAttendanceList({
        items: (batchAttendanceData.batches || []).filter(batch =>
          !(fromDate && toDate) || batch.percentage != null
        ),
        search: null,
        sort: root.querySelector('#class-attendance-sort'),
        target: classAttendanceList,
        searchableText: batch => batch.name,
        percentage: batch => batch.percentage,
        render: batches => batches.length
          ? batches.map(batch => html`<div class="subj hod-class-attendance-item"><div><div class="hod-class-attendance-title"><button class="batch-master-link" type="button" data-batch-master="${batch.name}" aria-label="Open ${batch.name} attendance master sheet">${batch.name}</button><span class="${pctClass(batch.percentage, d.threshold)}">${batch.percentage == null ? 'No data' : `${batch.percentage}%`}</span></div><small>${batch.students} students · ${batch.subjects} subjects</small></div>${bar(batch.percentage, d.threshold)}</div>`)
          : html`<div class="empty"><strong>${fromDate && toDate ? 'No attendance records in this date range.' : 'No uploaded batches found'}</strong></div>`
      });
    };
    const loadBatchAttendanceForDateRange = async () => {
      if (!batchMasterSheet.hidden) showBatchList();
      const request = ++batchRangeRequest;
      const fromDate = root.querySelector('#class-attendance-from').value;
      const toDate = root.querySelector('#class-attendance-to').value;
      if (!fromDate && !toDate) {
        batchRangePending = false;
        batchRangeError = '';
        batchAttendanceData = { batches: d.batches || [] };
        renderBatches();
        return;
      }
      if (!fromDate || !toDate) {
        batchRangePending = false;
        batchRangeError = 'Select both dates to filter attendance.';
        batchAttendanceData = { batches: [] };
        renderBatches();
        return;
      }
      batchRangePending = true;
      batchRangeError = '';
      batchAttendanceData = { batches: [] };
      renderBatches();
      try {
        const query = `fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(toDate)}`;
        const result = await api(`/hod/batches/attendance?${query}`);
        if (request !== batchRangeRequest) return;
        batchRangePending = false;
        batchAttendanceData = result;
        renderBatches();
      } catch (error) {
        if (request !== batchRangeRequest) return;
        batchRangePending = false;
        batchRangeError = error.message;
        renderBatches();
        toast(error.message, 'error');
      }
    };
    const renderSubjects = () => {
      const fromDate = root.querySelector('#subject-attendance-from').value;
      const toDate = root.querySelector('#subject-attendance-to').value;
      if ((fromDate || toDate) && (!fromDate || !toDate)) {
        subjectAttendanceList.innerHTML = '<div class="empty"><strong>Select both dates to filter attendance.</strong></div>';
        return;
      }
      if (subjectRangePending) {
        subjectAttendanceList.innerHTML = '<div class="empty"><strong>Loading attendance for this date range...</strong></div>';
        return;
      }
      if (subjectRangeError) {
        subjectAttendanceList.innerHTML = String(html`<div class="card error"><strong>Could not load attendance for this date range</strong><p>${subjectRangeError}</p></div>`);
        return;
      }
      const dateRangeSelected = Boolean(fromDate && toDate);
      const subjects = subjectAttendanceData.filter(subject =>
        !dateRangeSelected || subject.totalDays > 0
      );
      renderAttendanceList({
        items: subjects,
        search: null,
        sort: root.querySelector('#subject-attendance-sort'),
        target: subjectAttendanceList,
        searchableText: subject => `${subject.batch} ${subject.code} ${subject.name}`,
        percentage: subject => subject.averagePresent?.percentage,
        render: filteredSubjects => table([
          { h: 'Batch', v: subject => subject.batch },
          { h: 'Subject', v: subject => html`<button class="batch-master-link" type="button" data-subject-batch="${subject.batch}" data-subject-code="${subject.code}">${[subject.code, subject.name].filter(Boolean).join(' · ')}</button>` },
          { h: 'Type', v: subject => subject.trainingLecture ? 'Training' : 'Department' },
          { h: 'Average attendance', v: subject => subject.averagePresent ? `${subject.averagePresent.percentage}%` : '-' },
        ], filteredSubjects, dateRangeSelected ? 'No attendance records in this date range.' : 'No matching subjects found.')
      });
    };
    const loadSubjectAttendanceForDateRange = async () => {
      if (!subjectMasterSheet.hidden) showSubjectList();
      const request = ++subjectRangeRequest;
      const fromDate = root.querySelector('#subject-attendance-from').value;
      const toDate = root.querySelector('#subject-attendance-to').value;
      if (!fromDate && !toDate) {
        subjectRangePending = false;
        subjectRangeError = '';
        subjectAttendanceData = d.batchSubjects || [];
        renderSubjects();
        return;
      }
      if (!fromDate || !toDate) {
        subjectRangePending = false;
        subjectRangeError = '';
        subjectAttendanceData = [];
        renderSubjects();
        return;
      }
      subjectRangePending = true;
      subjectRangeError = '';
      subjectAttendanceData = [];
      renderSubjects();
      try {
        const query = `fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(toDate)}`;
        const result = await api(`/hod/batches/attendance?${query}`);
        if (request !== subjectRangeRequest) return;
        subjectRangePending = false;
        subjectAttendanceData = result.subjects || [];
        renderSubjects();
      } catch (error) {
        if (request !== subjectRangeRequest) return;
        subjectRangePending = false;
        subjectRangeError = error.message;
        renderSubjects();
        toast(error.message, 'error');
      }
    };
    let activeSubjectSheet = null;
    const showSubjectList = () => {
      subjectMasterSheet.hidden = true;
      subjectAttendanceFilters.hidden = false;
      subjectAttendanceList.hidden = false;
    };
    const subjectClassLabel = (item, index, classes) => {
      const sameDate = classes.filter(classItem => classItem.date === item.date);
      if (item.lectureNo) return `${fmtDate(item.date)} · Lecture ${item.lectureNo}`;
      const occurrence = classes.slice(0, index + 1).filter(classItem => classItem.date === item.date).length;
      return `${fmtDate(item.date)}${sameDate.length > 1 ? ` · Class ${occurrence}` : ''}`;
    };
    const downloadSubjectSheet = () => {
      if (!activeSubjectSheet) return;
      const { classes, students: subjectStudents } = activeSubjectSheet;
      const csvCell = value => {
        let text = String(value ?? '');
        if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
        return `"${text.replace(/"/g, '""')}"`;
      };
      const rows = [
        ['Student name', 'Enrollment number', ...classes.map(subjectClassLabel), 'Total present', 'Total classes', 'Overall attendance'],
        ...subjectStudents.map(student => [
          student.name,
          student.enrollmentNo,
          ...student.attendance.map(present => present ? 'Present' : 'Absent'),
          student.totalPresent,
          student.totalClasses,
          student.percentage == null ? '-' : `${student.percentage}%`
        ])
      ];
      const code = String(activeSubjectSheet.subject.code || 'subject').replace(/[^a-z0-9-]/gi, '-');
      download(new Blob([`\uFEFF${rows.map(row => row.map(csvCell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }), `${activeSubjectSheet.batch}-${code}-attendance-master-sheet.csv`);
    };
    const renderSubjectSheet = (sheet, dateRangeLabel) => {
      activeSubjectSheet = sheet;
      activeSubjectSheetRangeLabel = dateRangeLabel;
      subjectMasterSheet.innerHTML = String(html`
        <div class="page-head batch-master-head"><div><h3>${sheet.batch} · ${sheet.subject.code}${sheet.subject.name ? ` · ${sheet.subject.name}` : ''} Attendance Master Sheet</h3><p class="muted">Attendance for each recorded class date.</p>${dateRangeLabel ? html`<p class="muted">${dateRangeLabel}</p>` : ''}${activeSubjectEdits ? html`<p class="muted">Select a student's attendance cell to switch between Present and Absent.</p>` : ''}</div><div class="batch-master-actions"><button class="btn" type="button" data-subject-master-download ${activeSubjectEdits ? 'disabled' : ''}>Download CSV</button>${activeSubjectEdits
          ? html`<button class="btn primary" type="button" data-subject-master-save>Save changes</button><button class="btn" type="button" data-subject-master-cancel>Cancel</button>`
          : html`<button class="btn" type="button" data-subject-master-edit ${sheet.classes.length ? '' : 'disabled'}>Edit</button>`}<button class="btn" type="button" data-subject-master-back ${activeSubjectEdits ? 'disabled' : ''}>Back to subjects</button></div></div>
        <div class="stat batch-master-summary ${pctClass(sheet.overallAttendance.percentage, d.threshold)}"><span>Subject total attendance · ${dateRangeLabel ? 'Selected dates' : 'All dates'}</span><strong>${sheet.overallAttendance.percentage == null ? '-' : `${sheet.overallAttendance.percentage}%`}</strong><small>${sheet.overallAttendance.present} / ${sheet.overallAttendance.total} present</small></div>
        ${table([
          { h: 'Student name', v: student => student.name },
          { h: 'Enrollment number', v: student => student.enrollmentNo || '-' },
          ...sheet.classes.map((item, index) => ({
            h: subjectClassLabel(item, index, sheet.classes),
            v: student => {
              const present = activeSubjectEdits?.get(student.id)?.[index] ?? student.attendance[index];
              return activeSubjectEdits && student.id
                ? html`<button class="btn sm ${present ? 'primary' : ''}" type="button" data-subject-attendance-cell data-student-id="${student.id}" data-class-index="${index}" aria-pressed="${present}" aria-label="${student.name}: ${present ? 'Present' : 'Absent'}; click to change">${present ? 'Present' : 'Absent'}</button>`
                : present ? 'Present' : 'Absent';
            }
          })),
          { h: 'Total present', v: student => student.totalPresent },
          { h: 'Total classes', v: student => student.totalClasses },
          { h: 'Overall attendance', v: student => student.percentage == null ? '-' : `${student.percentage}%` }
        ], sheet.students, 'No students found for this subject batch roster.')}`);
      subjectMasterSheet.hidden = false;
      subjectAttendanceFilters.hidden = true;
      subjectAttendanceList.hidden = true;
    };
    const openSubjectSheet = async (batch, subjectCode) => {
      activeSubjectEdits = null;
      subjectAttendanceFilters.hidden = true;
      subjectAttendanceList.hidden = true;
      subjectMasterSheet.hidden = false;
      subjectMasterSheet.innerHTML = '<div class="empty"><strong>Loading subject attendance master sheet...</strong></div>';
      try {
        const path = `/hod/batches/${encodeURIComponent(batch)}/subjects/${encodeURIComponent(subjectCode)}/master-sheet`;
        const fromDate = root.querySelector('#subject-attendance-from').value;
        const toDate = root.querySelector('#subject-attendance-to').value;
        const query = fromDate && toDate
          ? `?fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(toDate)}`
          : '';
        const rangeLabel = fromDate && toDate ? `Showing attendance from ${fmtDate(fromDate)} to ${fmtDate(toDate)}.` : '';
        renderSubjectSheet(await api(`${path}${query}`), rangeLabel);
      } catch (error) {
        subjectMasterSheet.innerHTML = String(html`<div class="card error"><div class="page-head"><h3>Could not load subject master sheet</h3><button class="btn" type="button" data-subject-master-back>Back to subjects</button></div><p>${error.message}</p></div>`);
        toast(error.message, 'error');
      }
    };
    subjectAttendanceList.addEventListener('click', event => {
      const button = event.target.closest('[data-subject-batch]');
      if (button) openSubjectSheet(button.dataset.subjectBatch, button.dataset.subjectCode);
    });
    subjectMasterSheet.addEventListener('click', event => {
      if (event.target.closest('[data-subject-master-back]')) showSubjectList();
      if (event.target.closest('[data-subject-master-download]')) downloadSubjectSheet();
      if (event.target.closest('[data-subject-master-edit]') && activeSubjectSheet) {
        activeSubjectEdits = new Map(activeSubjectSheet.students
          .filter(student => student.id)
          .map(student => [student.id, [...student.attendance]]));
        renderSubjectSheet(activeSubjectSheet, activeSubjectSheetRangeLabel);
      }
      if (event.target.closest('[data-subject-master-cancel]') && activeSubjectSheet) {
        activeSubjectEdits = null;
        renderSubjectSheet(activeSubjectSheet, activeSubjectSheetRangeLabel);
      }
      const attendanceCell = event.target.closest('[data-subject-attendance-cell]');
      if (attendanceCell && activeSubjectEdits) {
        const attendance = activeSubjectEdits.get(attendanceCell.dataset.studentId);
        const classIndex = Number(attendanceCell.dataset.classIndex);
        if (attendance && Number.isInteger(classIndex) && classIndex >= 0 && classIndex < attendance.length) {
          attendance[classIndex] = !attendance[classIndex];
          renderSubjectSheet(activeSubjectSheet, activeSubjectSheetRangeLabel);
        }
      }
      const saveButton = event.target.closest('[data-subject-master-save]');
      if (saveButton && activeSubjectSheet) saveSubjectAttendance(saveButton);
    });
    const refreshAttendanceViews = async () => {
      const dashboard = await api('/hod/dashboard');
      Object.assign(d, dashboard);
      batchAttendanceData = { batches: d.batches || [] };
      subjectAttendanceData = d.batchSubjects || [];

      const overallStat = root.querySelector('.stats').firstElementChild;
      const overall = d.overall || null;
      overallStat.className = `stat ${pctClass(overall?.percentage ?? null, d.threshold)}`;
      overallStat.title = overall?.total
        ? 'Present ÷ (Present + Absent) × 100; excused records are excluded.'
        : 'No attendance records available';
      overallStat.querySelector('strong').textContent = overall?.percentage == null ? '-' : `${overall.percentage}%`;
      root.querySelector('#hod-student-count strong').textContent = d.students;
      root.querySelector('#hod-faculty-count strong').textContent = d.faculty;
      batchRangeError = '';
      subjectRangeError = '';
      renderBatches();
      renderSubjects();

      const rangeCache = new Map();
      const attendanceForRange = (fromDate, toDate) => {
        if (!fromDate || !toDate) return Promise.resolve(null);
        const query = `fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(toDate)}`;
        if (!rangeCache.has(query)) rangeCache.set(query, api(`/hod/batches/attendance?${query}`));
        return rangeCache.get(query);
      };
      const [batchRange, subjectRange] = await Promise.all([
        attendanceForRange(
          root.querySelector('#class-attendance-from').value,
          root.querySelector('#class-attendance-to').value
        ).catch(error => ({ error })),
        attendanceForRange(
          root.querySelector('#subject-attendance-from').value,
          root.querySelector('#subject-attendance-to').value
        ).catch(error => ({ error }))
      ]);
      if (batchRange?.error) {
        batchRangeError = batchRange.error.message;
        toast(`Attendance was saved, but batch attendance could not be refreshed: ${batchRange.error.message}`, 'error');
      } else if (batchRange) {
        batchAttendanceData = batchRange;
      }
      if (subjectRange?.error) {
        subjectRangeError = subjectRange.error.message;
        toast(`Attendance was saved, but subject attendance could not be refreshed: ${subjectRange.error.message}`, 'error');
      } else if (subjectRange) {
        subjectAttendanceData = subjectRange.subjects || [];
      }
      renderBatches();
      renderSubjects();

      if (studentsLoaded) {
        try {
          students = await api('/hod/students');
          if (studentAttendanceDetail) {
            const detailStudent = students.filter(student =>
              student.name === studentAttendanceDetail.student.name
              && String(student.rollNo || '').trim().toLowerCase()
                === String(studentAttendanceDetail.student.rollNo || '').trim().toLowerCase()
            );
            if (detailStudent.length === 1) {
              studentAttendanceDetail = await api(`/hod/students/${encodeURIComponent(detailStudent[0]._id)}/attendance`);
            }
          }
          renderStudents();
        } catch (error) {
          toast(`Attendance was saved, but student reports could not be refreshed: ${error.message}`, 'error');
        }
      }
      if (facultyLoaded) {
        try {
          faculty = await api('/hod/faculty');
          renderFaculty();
        } catch (error) {
          toast(`Attendance was saved, but faculty summaries could not be refreshed: ${error.message}`, 'error');
        }
      }
    };
    const saveSubjectAttendance = async saveButton => {
      const sheet = activeSubjectSheet;
      const classes = sheet.classes.map((item, index) => ({
        historyId: item.id,
        records: sheet.students
          .filter(student => student.id && activeSubjectEdits.get(student.id)?.[index] !== student.attendance[index])
          .map(student => ({
            studentId: student.id,
            present: activeSubjectEdits.get(student.id)[index]
          }))
      })).filter(item => item.records.length);
      if (!classes.length) {
        activeSubjectEdits = null;
        renderSubjectSheet(sheet, activeSubjectSheetRangeLabel);
        toast('No attendance changes to save.');
        return;
      }
      subjectMasterSheet.querySelectorAll('button').forEach(button => { button.disabled = true; });
      saveButton.textContent = 'Saving...';
      const path = `/hod/batches/${encodeURIComponent(sheet.batch)}/subjects/${encodeURIComponent(sheet.subject.code)}/attendance`;
      const fromDate = root.querySelector('#subject-attendance-from').value;
      const toDate = root.querySelector('#subject-attendance-to').value;
      const query = fromDate && toDate
        ? `?fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(toDate)}`
        : '';
      try {
        await api(`${path}${query}`, { method: 'PUT', body: { classes } });
      } catch (error) {
        renderSubjectSheet(sheet, activeSubjectSheetRangeLabel);
        toast(error.message, 'error');
        return;
      }
      activeSubjectEdits = null;
      toast('Attendance updated.');
      try {
        await refreshAttendanceViews();
      } catch (error) {
        toast(`Attendance was saved, but dashboard summaries could not be refreshed: ${error.message}`, 'error');
      }
      await openSubjectSheet(sheet.batch, sheet.subject.code);
    };
    root.querySelector('#class-attendance-from').onchange = loadBatchAttendanceForDateRange;
    root.querySelector('#class-attendance-to').onchange = loadBatchAttendanceForDateRange;
    root.querySelector('#class-attendance-sort').onchange = renderBatches;
    root.querySelector('#subject-attendance-from').onchange = loadSubjectAttendanceForDateRange;
    root.querySelector('#subject-attendance-to').onchange = loadSubjectAttendanceForDateRange;
    root.querySelector('#subject-attendance-sort').onchange = renderSubjects;
    renderBatches();
    renderSubjects();
    root.querySelector('#hod-students').onclick = () => { location.hash = '#/hod/students'; };
    root.querySelector('#hod-subject').onclick = () => { location.hash = '#/hod/subject'; };
  };
  await draw();
}

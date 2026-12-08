import { html } from './utils.js';
import { api } from './api.js';
import { icon, modal, toast } from './components.js';
import { logout } from './auth.js';

const N = { dashboard: ['Dashboard', 'dashboard'], att: ['My Attendance', 'check', '/student/attendance'], hist: ['Attendance History', 'history', '/student/history'], prof: ['Profile', 'user', '/profile'], set: ['Settings', 'gear', '/settings'] };
export const MENU = {
  student: u => [['Dashboard', 'dashboard', '/student/dashboard'], N.att, ['Form', 'file', '/student/form'], N.prof, N.set],
  faculty: u => [['Dashboard', 'dashboard', '/faculty/dashboard'], N.prof, N.set, ['Reset Data', 'history', '/faculty/reset']],
  hod: (u, path) => path.startsWith('/faculty/')
    ? [['Faculty Dashboard', 'dashboard', '/faculty/dashboard'], ['HOD', 'user', '/hod/dashboard'], ['Accounts', 'users', '/hod/accounts'], N.prof, N.set, ['Reset Data', 'history', '/faculty/reset']]
    : [['Dashboard', 'dashboard', '/hod/dashboard'], ['Faculty', 'users', '/faculty/dashboard'], ['Accounts', 'users', '/hod/accounts'], ['ID', 'user', '/hod/id'], N.prof, N.set],
  admin: u => [['Dashboard', 'dashboard', '/admin/dashboard'], ['Detail', 'file', '/admin/hods'], N.prof, N.set]
};
export function drawChrome(u, path, title) {
  const sb = document.getElementById('sidebar'), tb = document.getElementById('topbar'), sc = document.getElementById('scrim');
  sb.hidden = tb.hidden = false;
  const menu = u.role === 'hod' ? MENU.hod(u, path) : MENU[u.role](u);
  const activeRole = u.role === 'hod' && path.startsWith('/faculty/') ? 'faculty' : u.role;
  sb.innerHTML = String(html`<div class="brand admin-brand"><img src="/images/logo.png" alt="CampusAttend logo"><span>CampusAttend</span></div><nav>${menu.map(([t, i, p]) => html`<a href="#${p}" class="${p === path ? 'active' : ''}">${icon(i)}<span>${t}</span></a>`)}<button class="navlink" id="lo">${icon('out')}<span>Logout</span></button></nav>`);
  const bellButton = u.role === 'hod'
    ? html`<button class="topbar-bell" type="button" aria-label="Student form notifications">${icon('bell', 20)}<span class="topbar-bell-count" data-unread-count hidden></span></button>`
    : '';
  tb.innerHTML = String(html`<button class="btn ghost menu" id="mn" aria-label="Open menu">${icon('menu', 22)}</button><div class="crumbs"><small>${activeRole}</small><strong>${title}</strong></div>${bellButton}<div class="who"><span class="avatar">${(u.name || '?')[0]}</span><div><b>${u.name}</b><small>${activeRole}</small></div></div>`);
  const shut = () => { sb.classList.remove('open'); sc.hidden = true; };
  tb.querySelector('#mn').onclick = () => { sb.classList.add('open'); sc.hidden = false; }; sc.onclick = shut; sb.querySelectorAll('a').forEach(a => a.onclick = shut);
  sb.querySelector('#lo').onclick = async () => { await logout(); location.hash = '#/login'; };
  const bell = tb.querySelector('.topbar-bell');
  if (bell) {
    const countUnread = forms => {
      const unread = forms.filter(form => !form.readAt).length;
      const count = bell.querySelector('[data-unread-count]');
      count.textContent = unread > 99 ? '99+' : String(unread);
      count.hidden = unread === 0;
      bell.classList.toggle('has-unread', unread > 0);
    };
    bell.onclick = async () => {
      bell.disabled = true;
      try {
        const forms = await api('/hod/forms');
        countUnread(forms);
        const notificationModal = modal({
          title: 'Student forms',
          body: forms.length ? html`<div class="hod-form-notifications">${forms.map(form => html`
            <article class="hod-form-notification ${form.readAt ? '' : 'unread'}" data-notification="${form._id}">
              <button class="hod-form-notification-trigger" type="button" data-open-form="${form._id}" aria-expanded="false">
                <span><strong>${form.studentName}</strong><small>${new Date(form.createdAt).toLocaleString()}</small></span>
                <span class="hod-form-status" data-form-status>${form.readAt ? 'Read' : 'Unread'}</span>
              </button>
              <div class="hod-form-details" data-form-details hidden>
                <p><strong>Name:</strong> ${form.name}</p>
                <p><strong>Enrollment number:</strong> ${form.enrollmentNumber}</p>
                <p><strong>Semester:</strong> ${form.semester}</p>
                <p><strong>Description:</strong><br>${form.description}</p>
                <p><strong>Decision:</strong> <span data-form-decision>${form.status === 'accepted' ? `Accepted · ${form.lectureCount} lectures` : form.status === 'rejected' ? 'Rejected' : 'Pending'}</span></p>
                <div class="hod-form-actions" data-form-actions ${!form.status || form.status === 'pending' ? '' : 'hidden'}>
                  <button class="btn sm good" type="button" data-accept-form="${form._id}">Accept</button>
                  <button class="btn sm danger" type="button" data-reject-form="${form._id}">Reject</button>
                </div>
                <form class="hod-form-lecture-count" data-lecture-count-form hidden>
                  <label>Lecture count<input name="lectureCount" type="number" min="1" max="10000" step="1" required></label>
                  <p class="login-error" data-accept-error role="alert" hidden></p>
                  <div class="hod-file-actions"><button class="btn sm good" type="button" data-confirm-accept>Confirm accept</button><button class="btn sm" type="button" data-cancel-accept>Cancel</button></div>
                </form>
              </div>
            </article>
          `)}</div>` : html`<div class="empty"><strong>No student forms received</strong></div>`
        });
        notificationModal.el.querySelectorAll('[data-open-form]').forEach(button => {
          button.onclick = async () => {
            const form = forms.find(item => item._id === button.dataset.openForm);
            const notification = button.closest('[data-notification]');
            const details = notification.querySelector('[data-form-details]');
            if (!form.readAt) {
              button.disabled = true;
              try {
                const result = await api(`/hod/forms/${encodeURIComponent(form._id)}/read`, { method: 'PATCH' });
                form.readAt = result.readAt;
                notification.classList.remove('unread');
                notification.querySelector('[data-form-status]').textContent = 'Read';
                countUnread(forms);
              } catch (error) {
                toast(error.message, 'error');
                button.disabled = false;
                return;
              }
              button.disabled = false;
            }
            details.hidden = !details.hidden;
            button.setAttribute('aria-expanded', String(!details.hidden));
          };
        });
        const updateDecision = (form, notification, result) => {
          form.status = result.status;
          if (result.lectureCount != null) form.lectureCount = result.lectureCount;
          notification.querySelector('[data-form-decision]').textContent = form.status === 'accepted'
            ? `Accepted · ${form.lectureCount} lectures`
            : 'Rejected';
          notification.querySelector('[data-form-actions]').hidden = true;
          notification.querySelector('[data-lecture-count-form]').hidden = true;
        };
        notificationModal.el.querySelectorAll('[data-accept-form]').forEach(button => {
          button.onclick = () => {
            const notification = button.closest('[data-notification]');
            const countForm = notification.querySelector('[data-lecture-count-form]');
            notification.querySelector('[data-form-actions]').hidden = true;
            countForm.hidden = false;
            countForm.querySelector('[name="lectureCount"]').focus();
          };
        });
        notificationModal.el.querySelectorAll('[data-cancel-accept]').forEach(button => {
          button.onclick = () => {
            const notification = button.closest('[data-notification]');
            notification.querySelector('[data-lecture-count-form]').hidden = true;
            notification.querySelector('[data-form-actions]').hidden = false;
          };
        });
        notificationModal.el.querySelectorAll('[data-lecture-count-form]').forEach(countForm => {
          const submitButton = countForm.querySelector('[data-confirm-accept]');
          const submitAcceptance = async event => {
            event.preventDefault();
            if (submitButton.disabled || !countForm.reportValidity()) return;
            const notification = countForm.closest('[data-notification]');
            const studentForm = forms.find(item => item._id === notification.dataset.notification);
            const errorMessage = countForm.querySelector('[data-accept-error]');
            errorMessage.hidden = true;
            submitButton.disabled = true;
            submitButton.textContent = 'Accepting...';
            try {
              if (!studentForm) throw new Error('Student form not found. Refresh and try again.');
              const result = await api(`/hod/forms/${encodeURIComponent(studentForm._id)}/accept`, {
                method: 'PATCH',
                body: { lectureCount: Number(new FormData(countForm).get('lectureCount')) }
              });
              updateDecision(studentForm, notification, result);
              toast('Student form accepted');
            } catch (error) {
              errorMessage.textContent = error.message;
              errorMessage.hidden = false;
              toast(error.message, 'error');
              submitButton.textContent = 'Confirm accept';
              submitButton.disabled = false;
            }
          };
          countForm.onsubmit = submitAcceptance;
          submitButton.onclick = submitAcceptance;
        });
        notificationModal.el.querySelectorAll('[data-reject-form]').forEach(button => {
          button.onclick = async () => {
            const notification = button.closest('[data-notification]');
            const studentForm = forms.find(item => item._id === button.dataset.rejectForm);
            button.disabled = true;
            try {
              const result = await api(`/hod/forms/${encodeURIComponent(studentForm._id)}/reject`, { method: 'PATCH' });
              updateDecision(studentForm, notification, result);
              toast('Student form rejected');
            } catch (error) {
              toast(error.message, 'error');
              button.disabled = false;
            }
          };
        });
      } catch (error) {
        toast(error.message, 'error');
      } finally {
        bell.disabled = false;
      }
    };
    api('/hod/forms').then(countUnread).catch(error => toast(error.message, 'error'));
  }
}
export const hideChrome = () => {
  document.getElementById('sidebar').hidden = document.getElementById('topbar').hidden = true;
};

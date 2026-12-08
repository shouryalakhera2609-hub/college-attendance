import { api } from '../js/api.js';
import { html } from '../js/utils.js';
import { modal, table, toast } from '../js/components.js';

export async function render(root) {
  const draw = async () => {
    const hods = (await api('/admin/active-hods')).filter(hod => hod.active);
    root.innerHTML = String(html`<div class="page-head"><div><h2>Accounts</h2><p>Manage active HOD accounts for your college.</p></div></div>
      ${table([
        { h: 'HOD name', v: hod => hod.name },
        { h: 'Department', v: hod => hod.department || '-' },
        { h: 'Action', v: hod => html`<button class="btn sm danger" type="button" data-delete-hod="${hod.id}">Delete</button>` }
      ], hods, 'No active HOD accounts found for this college.')}`);
    root.querySelectorAll('[data-delete-hod]').forEach(button => {
      button.onclick = () => {
        const hod = hods.find(item => item.id === button.dataset.deleteHod);
        if (!hod) return;
        const confirmation = modal({
          title: 'Delete HOD account',
          body: html`<form class="form">
            <p>Permanently delete <strong>${hod.name}</strong>'s account? Department, attendance, uploaded data, and other existing records will be kept.</p>
            <label>Type DELETE to confirm<input data-delete-confirmation autocomplete="off" required></label>
            <div class="hod-file-actions"><button class="btn" type="button" data-cancel-delete>Cancel</button><button class="btn danger" type="submit" data-confirm-delete disabled>Delete account</button></div>
          </form>`
        });
        const form = confirmation.el.querySelector('form');
        const input = form.querySelector('[data-delete-confirmation]');
        const deleteButton = form.querySelector('[data-confirm-delete]');
        let deleting = false;
        form.querySelector('[data-cancel-delete]').onclick = () => confirmation.close();
        input.oninput = () => {
          deleteButton.disabled = input.value.trim().toLowerCase() !== 'delete';
        };
        form.onsubmit = async event => {
          event.preventDefault();
          if (deleting || input.value.trim().toLowerCase() !== 'delete') return;
          deleting = true;
          deleteButton.disabled = true;
          deleteButton.textContent = 'Deleting...';
          try {
            await api(`/admin/active-hods/${encodeURIComponent(hod.id)}`, { method: 'DELETE' });
            confirmation.close();
            toast('HOD account deleted. Existing data was kept.');
            await draw();
          } catch (error) {
            deleting = false;
            deleteButton.disabled = false;
            deleteButton.textContent = 'Delete account';
            toast(error.message, 'error');
          }
        };
      };
    });
  };
  await draw();
}

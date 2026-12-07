import { api } from '../js/api.js';
import { html } from '../js/utils.js';
import { modal, table, toast } from '../js/components.js';

export async function render(root) {
  let hodIds = await api('/admin/hod-ids');

  const draw = () => {
    root.innerHTML = String(html`<div class="page-head"><h2>HOD ID</h2><button class="btn primary" id="add-hod" type="button">Add</button></div>
      <div class="card">${table([
        { h: 'Department Name', v: hod => hod.department || '-' },
        { h: 'HOD Login Email', v: hod => hod.instId || '-' },
        { h: 'Action', v: hod => html`<button class="btn sm" type="button" data-edit-hod="${hod.id}">Edit</button> <button class="btn ghost sm" type="button" data-delete-hod="${hod.id}">Delete</button>` }
      ], hodIds, 'No HOD IDs saved yet.')}</div>`);

    root.querySelector('#add-hod').onclick = () => openEditor();
    root.querySelectorAll('[data-edit-hod]').forEach(button => {
      button.onclick = () => openEditor(hodIds.find(hod => hod.id === button.dataset.editHod));
    });
    root.querySelectorAll('[data-delete-hod]').forEach(button => {
      button.onclick = async () => {
        const hod = hodIds.find(item => item.id === button.dataset.deleteHod);
        if (!hod || !window.confirm(`Delete HOD ID "${hod.instId}" for ${hod.department}?`)) return;
        try {
          await api(`/admin/hod-ids/${encodeURIComponent(hod.id)}`, { method: 'DELETE' });
          hodIds = hodIds.filter(item => item.id !== hod.id);
          draw();
          toast('HOD ID deleted');
        } catch (error) {
          toast(error.message, 'error');
        }
      };
    });
  };

  const openEditor = hod => {
    const editing = Boolean(hod);
    const editor = modal({
      title: editing ? 'Edit HOD ID' : 'Add HOD ID',
      body: html`<form class="form" id="hod-id-form">
        <label for="hod-id-department">Department</label>
        <input id="hod-id-department" name="departmentName" type="text" maxlength="100" value="${hod?.department || ''}" required>
        <label for="hod-id-inst-id">HOD Login Email</label>
        <input id="hod-id-inst-id" name="instId" type="email" maxlength="254" value="${hod?.instId || ''}" autocomplete="email" required>
        <p id="hod-id-status" role="status" aria-live="polite"></p>
        <button class="btn primary" type="button" id="save-hod-id">Save</button>
      </form>`
    });
    const form = editor.el.querySelector('#hod-id-form');
    const submit = form.querySelector('#save-hod-id');
    const status = form.querySelector('#hod-id-status');
    submit.onclick = async event => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      submit.disabled = true;
      submit.textContent = 'Saving...';
      status.textContent = 'Saving HOD ID...';
      try {
        const body = {
          departmentName: form.querySelector('#hod-id-department').value,
          instId: form.querySelector('#hod-id-inst-id').value
        };
        const saved = await api(
          editing ? `/admin/hod-ids/${encodeURIComponent(hod.id)}` : '/admin/hod-ids',
          { method: editing ? 'PATCH' : 'POST', body }
        );
        hodIds = editing
          ? hodIds.map(item => item.id === saved.id ? saved : item)
          : [...hodIds, saved];
        editor.close();
        draw();
        toast(editing ? 'HOD ID updated' : 'HOD ID saved');
      } catch (error) {
        submit.disabled = false;
        submit.textContent = 'Save';
        status.textContent = error.message;
        toast(error.message, 'error');
      }
    };
  };

  draw();
}

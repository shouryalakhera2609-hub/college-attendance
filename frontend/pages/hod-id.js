import { api } from '../js/api.js';
import { html } from '../js/utils.js';
import { modal, table, toast } from '../js/components.js';

export async function render(root) {
  let entries = await api('/hod/faculty-ids');

  const draw = () => {
    root.innerHTML = String(html`<div class="page-head"><h2>ID</h2><button class="btn primary" id="add-faculty-id" type="button">Add</button></div>
      <div class="card">${table([
        { h: 'Name', v: entry => entry.name },
        { h: 'Email', v: entry => entry.email || '-' },
        { h: 'Mobile number', v: entry => entry.mobile || '-' },
        { h: 'Quick Login', v: entry => entry.hasPin ? 'PIN set' : 'PIN required' },
        { h: 'Action', v: entry => html`<button class="btn sm" type="button" data-edit-faculty-id="${entry.id}">Edit</button> <button class="btn ghost sm" type="button" data-delete-faculty-id="${entry.id}">Delete</button>` }
      ], entries, 'No IDs saved yet.')}</div>`);

    root.querySelector('#add-faculty-id').onclick = () => openEditor();
    root.querySelectorAll('[data-edit-faculty-id]').forEach(button => {
      button.onclick = () => openEditor(entries.find(entry => entry.id === button.dataset.editFacultyId));
    });
    root.querySelectorAll('[data-delete-faculty-id]').forEach(button => {
      button.onclick = () => confirmDelete(entries.find(entry => entry.id === button.dataset.deleteFacultyId));
    });
  };

  const confirmDelete = entry => {
    if (!entry) return;
    const confirmation = modal({
      title: 'Delete ID',
      body: html`<form class="form">
        <p>This will permanently delete the ID for <strong>${entry.name}</strong>.</p>
        <label>Type DELETE to confirm<input data-delete-confirmation autocomplete="off"></label>
        <div class="hod-file-actions"><button class="btn" type="button" data-cancel-delete>Cancel</button><button class="btn danger" type="button" data-confirm-delete disabled>Delete ID</button></div>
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
    const deleteEntry = async event => {
      event.preventDefault();
      if (deleting || input.value.trim().toLowerCase() !== 'delete') return;
      deleting = true;
      deleteButton.disabled = true;
      deleteButton.textContent = 'Deleting...';
      try {
        await api(`/hod/faculty-ids/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
        entries = entries.filter(item => item.id !== entry.id);
        confirmation.close();
        draw();
        toast('ID deleted');
      } catch (error) {
        deleting = false;
        deleteButton.disabled = false;
        deleteButton.textContent = 'Delete ID';
        toast(error.message, 'error');
      }
    };
    form.onsubmit = deleteEntry;
    deleteButton.onclick = deleteEntry;
  };

  const openEditor = entry => {
    const editing = Boolean(entry);
    const editor = modal({
      title: editing ? 'Edit ID' : 'Add ID',
      body: html`<form class="form" id="faculty-id-form">
        <label for="faculty-id-name">Name</label>
        <input id="faculty-id-name" name="name" type="text" maxlength="100" value="${entry?.name || ''}" required>
        <label for="faculty-id-email">Email</label>
        <input id="faculty-id-email" name="email" type="email" maxlength="254" value="${entry?.email || ''}" autocomplete="email" required>
        <label for="faculty-id-mobile">Mobile number</label>
        <input id="faculty-id-mobile" name="mobile" type="tel" inputmode="numeric" pattern="[0-9]{10}" maxlength="10" title="Enter exactly 10 digits" value="${entry?.mobile || ''}" autocomplete="tel-national" required>
        <label for="faculty-id-pin">Faculty login PIN</label>
        <input id="faculty-id-pin" name="pin" type="text" minlength="4" maxlength="64" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${editing && entry?.hasPin ? 'Leave blank to keep current PIN' : 'Enter a PIN'}" ${!editing || !entry?.hasPin ? 'required' : ''}>
        <small>${editing && entry?.hasPin ? 'Enter a new PIN only if you want to reset it.' : 'Faculty will use this PIN with the email.'}</small>
        <p id="faculty-id-status" role="status" aria-live="polite"></p>
        <button class="btn primary" type="button" id="save-faculty-id">Save</button>
      </form>`
    });
    const form = editor.el.querySelector('#faculty-id-form');
    const submit = form.querySelector('#save-faculty-id');
    const status = form.querySelector('#faculty-id-status');
    const saveId = async event => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      submit.disabled = true;
      submit.textContent = 'Saving...';
      status.textContent = 'Saving ID...';
      try {
        await api(
          editing ? `/hod/faculty-ids/${encodeURIComponent(entry.id)}` : '/hod/faculty-ids',
          {
            method: editing ? 'PATCH' : 'POST',
            body: {
              name: form.querySelector('#faculty-id-name').value,
              email: form.querySelector('#faculty-id-email').value,
              mobile: form.querySelector('#faculty-id-mobile').value,
              ...(form.querySelector('#faculty-id-pin').value
                ? { pin: form.querySelector('#faculty-id-pin').value }
                : {})
            }
          }
        );
        entries = await api('/hod/faculty-ids');
        editor.close();
        draw();
        toast(editing ? 'ID updated' : 'ID saved');
      } catch (error) {
        submit.disabled = false;
        submit.textContent = 'Save';
        status.textContent = error.message;
        toast(error.message, 'error');
      }
    };
    form.onsubmit = saveId;
    submit.onclick = saveId;
  };

  draw();
}

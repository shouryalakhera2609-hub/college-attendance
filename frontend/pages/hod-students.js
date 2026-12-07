import { api, apiDownload, apiFile } from '../js/api.js';
import { download, modal, table, toast } from '../js/components.js';
import { html } from '../js/utils.js';

export async function render(root) {
  const draw = async () => {
    const files = await api('/hod/files?kind=student-list');
    root.innerHTML = String(html`<div class="page-head"><div><h2>Student Lists</h2><p>Upload student-list CSV files in any column format. These files are stored as lists and do not create student accounts.</p></div><div class="student-toolbar"><button class="btn primary" id="upload-csv">Add Student List CSV</button></div></div>
      <section class="card">
        <input class="file-input" id="student-list-csv" type="file" accept=".csv,text/csv">
        <div id="student-list-files">${files.length
          ? files.map(file => html`<div class="hod-file-row"><div><h4>${file.fileName}</h4><p>Added ${new Date(file.createdAt).toLocaleString()}</p></div><div class="hod-file-actions"><button class="btn sm primary" type="button" data-open-student-list="${file._id}">Open</button><button class="btn sm" type="button" data-edit-student-list="${file._id}">Edit</button><button class="btn sm" type="button" data-replace-student-list="${file._id}">Replace</button><button class="btn sm danger" type="button" data-delete-student-list="${file._id}">Delete</button></div></div>`)
          : html`<div class="empty"><strong>No student lists uploaded yet</strong></div>`}</div>
        <div id="student-list-preview"></div>
      </section>`);
    const input = root.querySelector('#student-list-csv');
    const uploadButton = root.querySelector('#upload-csv');
    uploadButton.onclick = () => {
      input.dataset.replaceId = '';
      input.click();
    };
    root.querySelectorAll('[data-replace-student-list]').forEach(button => {
      button.onclick = () => {
        input.dataset.replaceId = button.dataset.replaceStudentList;
        input.click();
      };
    });
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        input.dataset.replaceId = '';
        return;
      }
      if (!file.name.toLowerCase().endsWith('.csv')) {
        toast('Please select a CSV file.', 'error');
        input.value = '';
        input.dataset.replaceId = '';
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        toast('CSV file must be 2 MB or smaller.', 'error');
        input.value = '';
        input.dataset.replaceId = '';
        return;
      }
      const replaceId = input.dataset.replaceId;
      uploadButton.disabled = true;
      try {
        const replaceQuery = replaceId ? `&replaceId=${encodeURIComponent(replaceId)}` : '';
        const result = await apiFile(`/hod/files?fileName=${encodeURIComponent(file.name)}&kind=student-list${replaceQuery}`, file);
        input.value = '';
        input.dataset.replaceId = '';
        toast(replaceId
          ? `Student list replaced: ${result.added} rows added, ${result.removed} rows removed`
          : 'Student list saved');
        await draw();
      } catch (error) {
        toast(error.message, 'error');
        input.value = '';
        input.dataset.replaceId = '';
        uploadButton.disabled = false;
      }
    };
    const preview = root.querySelector('#student-list-preview');
    const openStudentList = async (file, editMode) => {
      preview.innerHTML = '<div class="empty"><strong>Opening file...</strong></div>';
      try {
        const data = await api(`/hod/files/${encodeURIComponent(file._id)}/preview`);
        const rows = data.rows.map((cells, rowIndex) => ({ cells, rowIndex }));
        const columnCount = Math.max(0, ...rows.map(row => row.cells.length));
        preview.innerHTML = String(html`<section class="card">
          <div class="page-head"><div><h3>${file.fileName}</h3><p>${data.totalRows} rows${data.truncated ? ' · Showing the first 500 rows' : ''}</p></div><div class="hod-file-actions"><button class="btn sm primary" type="button" data-download-open-student-list>Download</button><button class="btn sm" type="button" data-close-student-list>Close</button></div></div>
          ${table([
            ...Array.from({ length: columnCount }, (_, index) => ({ h: `Column ${index + 1}`, v: row => row.cells[index] ?? '' })),
            ...(editMode ? [{ h: 'Action', v: row => html`<button class="btn sm" data-edit-student-list-row="${row.rowIndex}" type="button">Edit row</button>` }] : [])
          ], rows, 'This file has no rows.')}
        </section>`);
        preview.querySelector('[data-download-open-student-list]').onclick = async event => {
          const button = event.currentTarget;
          button.disabled = true;
          try {
            download(await apiDownload(`/hod/files/${encodeURIComponent(file._id)}`), file.fileName);
          } catch (error) {
            toast(error.message, 'error');
          } finally {
            button.disabled = false;
          }
        };
        preview.querySelector('[data-close-student-list]').onclick = () => preview.replaceChildren();
        preview.querySelectorAll('[data-edit-student-list-row]').forEach(button => {
          button.onclick = () => editStudentListRow(
            file,
            Number(button.dataset.editStudentListRow),
            rows[Number(button.dataset.editStudentListRow)].cells,
            columnCount,
            () => openStudentList(file, true)
          );
        });
        if (data.truncated) preview.querySelector('section').insertAdjacentHTML('beforeend', '<p class="muted">Only the first 500 rows are shown.</p>');
        preview.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (error) {
        preview.replaceChildren();
        toast(error.message, 'error');
      }
    };
    root.querySelectorAll('[data-open-student-list]').forEach(button => {
      button.onclick = () => {
        const file = files.find(item => item._id === button.dataset.openStudentList);
        if (file) openStudentList(file, false);
      };
    });
    root.querySelectorAll('[data-edit-student-list]').forEach(button => {
      button.onclick = () => {
        const file = files.find(item => item._id === button.dataset.editStudentList);
        if (file) openStudentList(file, true);
      };
    });
    root.querySelectorAll('[data-delete-student-list]').forEach(button => {
      button.onclick = async () => {
        const file = files.find(item => item._id === button.dataset.deleteStudentList);
        if (!file) return;
        const confirmation = modal({ title: 'Delete student list', body: html`<form class="form">
          <p>This will permanently delete <strong>${file.fileName}</strong>.</p>
          <label>Type DELETE to confirm<input data-delete-confirmation autocomplete="off"></label>
          <div class="hod-file-actions"><button class="btn" type="button" data-cancel-delete>Cancel</button><button class="btn danger" type="submit" data-confirm-delete disabled>Delete file</button></div>
        </form>` });
        const form = confirmation.el.querySelector('form');
        const deleteInput = form.querySelector('[data-delete-confirmation]');
        const confirmButton = form.querySelector('[data-confirm-delete]');
        form.querySelector('[data-cancel-delete]').onclick = () => confirmation.close();
        deleteInput.oninput = () => {
          confirmButton.disabled = deleteInput.value.trim().toLowerCase() !== 'delete';
        };
        form.onsubmit = async event => {
          event.preventDefault();
          if (deleteInput.value.trim().toLowerCase() !== 'delete' || confirmButton.disabled) return;
          confirmButton.disabled = true;
          confirmButton.textContent = 'Deleting...';
          try {
            await api(`/hod/files/${encodeURIComponent(file._id)}`, { method: 'DELETE' });
            confirmation.close();
            toast('Student list deleted');
            await draw();
          } catch (error) {
            toast(error.message, 'error');
            confirmButton.disabled = false;
            confirmButton.textContent = 'Delete file';
          }
        };
      };
    });
  };
  await draw();
}

function editStudentListRow(file, rowIndex, cells, columnCount, refresh) {
  const rowCells = Array.from({ length: columnCount }, (_, index) => cells[index] ?? '');
  const dialog = modal({ title: `Edit Row ${rowIndex + 1}`, body: html`<form class="form">
    ${rowCells.map((value, index) => html`<label>Column ${index + 1}<textarea name="cell-${index}" maxlength="10000" rows="2">${value}</textarea></label>`)}
    <button class="btn primary" type="submit">Save row</button>
  </form>` });
  const form = dialog.el.querySelector('form');
  const saveButton = form.querySelector('button[type="submit"]');
  const saveRow = async () => {
    if (saveButton.disabled) return;
    const formData = new FormData(form);
    const updatedCells = rowCells.map((_, index) => String(formData.get(`cell-${index}`) || ''));
    saveButton.disabled = true;
    saveButton.textContent = 'Saving...';
    const payload = new Blob([JSON.stringify({ cells: updatedCells })], { type: 'application/octet-stream' });
    try {
      await apiFile(`/hod/files/${encodeURIComponent(file._id)}/rows/${rowIndex}`, payload, { method: 'PUT' });
      dialog.close();
      toast('Row updated');
      await refresh();
    } catch (error) {
      toast(error.message, 'error');
      saveButton.disabled = false;
      saveButton.textContent = 'Save row';
    }
  };
  form.onsubmit = event => {
    event.preventDefault();
    saveRow();
  };
  saveButton.onclick = event => {
    event.preventDefault();
    saveRow();
  };
}

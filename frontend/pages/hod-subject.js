import { api, apiDownload, apiFile } from '../js/api.js';
import { html } from '../js/utils.js';
import { download, modal, table, toast } from '../js/components.js';

export async function render(root) {
  const draw = async () => {
    const [departmentFiles, trainingFiles] = await Promise.all([
      api('/hod/files?kind=department-csv'),
      api('/hod/files?kind=training-csv')
    ]);
    root.innerHTML = String(html`<div class="grid two">
      ${csvSection('department', 'Department', departmentFiles)}
      ${csvSection('training', 'Training', trainingFiles)}
    </div>`);
    wireCsvSection(root.querySelector('[data-csv-section="department"]'), 'department-csv', departmentFiles, draw);
    wireCsvSection(root.querySelector('[data-csv-section="training"]'), 'training-csv', trainingFiles, draw);
  };
  await draw();
}

function csvSection(section, title, files) {
  return html`<section class="card" data-csv-section="${section}">
    <div class="page-head"><div><h3>${title}</h3></div><button class="btn primary" data-add-csv type="button">Add CSV</button></div>
    <input class="file-input" data-csv-input type="file" accept=".csv,text/csv">
    ${files.length
      ? files.map(file => html`<div class="hod-file-row"><div><h4>${file.fileName}</h4><p>Added ${new Date(file.createdAt).toLocaleString()}</p></div><div class="hod-file-actions"><button class="btn sm primary" data-open-csv="${file._id}" type="button">Open</button><button class="btn sm" data-edit-csv="${file._id}" type="button">Edit</button><button class="btn sm" data-replace-csv="${file._id}" type="button">Replace</button></div></div>`)
      : html`<div class="empty"><strong>No CSV files added yet</strong></div>`}
    <div data-csv-preview></div>
  </section>`;
}

function wireCsvSection(section, kind, files, refreshList) {
  const input = section.querySelector('[data-csv-input]');
  const preview = section.querySelector('[data-csv-preview]');
  const addButton = section.querySelector('[data-add-csv]');
  addButton.onclick = () => {
    input.dataset.replaceId = '';
    input.click();
  };
  section.querySelectorAll('[data-replace-csv]').forEach(button => {
    button.onclick = () => {
      input.dataset.replaceId = button.dataset.replaceCsv;
      input.click();
    };
  });
  const openCsv = async (file, editMode) => {
    preview.innerHTML = '<div class="empty"><strong>Opening file...</strong></div>';
    try {
      const data = await api(`/hod/files/${encodeURIComponent(file._id)}/preview`);
      const rows = data.rows.map((cells, rowIndex) => ({ cells, rowIndex }));
      const columnCount = Math.max(0, ...rows.map(row => row.cells.length));
      preview.innerHTML = String(html`<section class="card">
        <div class="page-head"><div><h3>${file.fileName}</h3><p>${data.totalRows} rows${data.truncated ? ' · Showing the first 500 rows' : ''}</p></div><div class="hod-file-actions"><button class="btn sm primary" data-download-csv type="button">Download</button><button class="btn sm danger" data-delete-csv type="button">Delete</button><button class="btn sm" data-close-csv type="button">Close</button></div></div>
        ${table([
          ...Array.from({ length: columnCount }, (_, index) => ({ h: `Column ${index + 1}`, v: row => row.cells[index] ?? '' })),
          ...(editMode ? [{ h: 'Action', v: row => html`<button class="btn sm" data-edit-csv-row="${row.rowIndex}" type="button">Edit row</button>` }] : [])
        ], rows, 'This file has no rows.')}
      </section>`);
      preview.querySelector('[data-download-csv]').onclick = async event => {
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
      preview.querySelector('[data-delete-csv]').onclick = () => {
        const confirmation = modal({ title: 'Delete CSV file', body: html`<form class="form">
          <p>This will permanently delete <strong>${file.fileName}</strong>.</p>
          <label>Type DELETE to confirm<input data-delete-confirmation autocomplete="off"></label>
          <div class="hod-file-actions"><button class="btn" type="button" data-cancel-delete>Cancel</button><button class="btn danger" type="submit" data-confirm-delete disabled>Delete file</button></div>
        </form>` });
        const form = confirmation.el.querySelector('form');
        const input = form.querySelector('[data-delete-confirmation]');
        const confirmButton = form.querySelector('[data-confirm-delete]');
        form.querySelector('[data-cancel-delete]').onclick = () => confirmation.close();
        input.oninput = () => {
          confirmButton.disabled = input.value.trim().toLowerCase() !== 'delete';
        };
        const deleteFile = async () => {
          if (input.value.trim().toLowerCase() !== 'delete' || confirmButton.disabled) return;
          confirmButton.disabled = true;
          confirmButton.textContent = 'Deleting...';
          try {
            await api(`/hod/files/${encodeURIComponent(file._id)}`, { method: 'DELETE' });
            confirmation.close();
            window.location.reload();
          } catch (error) {
            toast(error.message, 'error');
            confirmButton.disabled = false;
            confirmButton.textContent = 'Delete file';
          }
        };
        form.onsubmit = event => {
          event.preventDefault();
          deleteFile();
        };
        confirmButton.onclick = event => {
          event.preventDefault();
          deleteFile();
        };
      };
      if (data.truncated) preview.querySelector('section').insertAdjacentHTML('beforeend', '<p class="muted">Only the first 500 rows are shown.</p>');
      preview.querySelector('[data-close-csv]').onclick = () => preview.replaceChildren();
      preview.querySelectorAll('[data-edit-csv-row]').forEach(button => {
        button.onclick = () => editCsvRow(file, Number(button.dataset.editCsvRow), rows[Number(button.dataset.editCsvRow)].cells, columnCount, () => openCsv(file, true));
      });
      preview.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (error) {
      preview.replaceChildren();
      toast(error.message, 'error');
    }
  };
  section.querySelectorAll('[data-open-csv]').forEach(button => {
    button.onclick = () => {
      const file = files.find(item => item._id === button.dataset.openCsv);
      if (file) openCsv(file, false);
    };
  });
  section.querySelectorAll('[data-edit-csv]').forEach(button => {
    button.onclick = () => {
      const file = files.find(item => item._id === button.dataset.editCsv);
      if (file) openCsv(file, true);
    };
  });
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv')) {
      toast('Please select a CSV file.', 'error');
      input.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast('CSV file must be 2 MB or smaller.', 'error');
      input.value = '';
      return;
    }
    const replaceId = input.dataset.replaceId;
    addButton.disabled = true;
    try {
      const replaceQuery = replaceId ? `&replaceId=${encodeURIComponent(replaceId)}` : '';
      const result = await apiFile(`/hod/files?fileName=${encodeURIComponent(file.name)}&kind=${kind}${replaceQuery}`, file);
      input.value = '';
      input.dataset.replaceId = '';
      toast(replaceId
        ? `CSV updated: ${result.added} rows added, ${result.removed} rows removed`
        : 'CSV file saved');
      await refreshList();
    } catch (error) {
      toast(error.message, 'error');
      input.value = '';
      input.dataset.replaceId = '';
      addButton.disabled = false;
    }
  };
}

function editCsvRow(file, rowIndex, cells, columnCount, refresh) {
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

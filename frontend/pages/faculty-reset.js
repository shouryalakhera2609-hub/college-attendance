import { api } from '../js/api.js';
import { html } from '../js/utils.js';
import { modal, toast } from '../js/components.js';

export async function render(root, { user }) {
  root.innerHTML = String(html`<div class="card">
    <h2>Reset faculty data</h2>
    <div class="alert bad"><strong>This permanently deletes your faculty data from the database.</strong>
      <p>Saved subjects, subject attendance history, attendance sessions and records, and class assignments will be deleted. For each subject saved by you, attendance history entered by every faculty member will also be deleted, resetting that subject's total days and average attendance to zero for everyone. Your faculty account, profile, and student/class master data will remain.</p>
    </div>
    <button class="btn danger" type="button" id="open-reset-confirmation">Reset all faculty data</button>
  </div>`);
  root.querySelector('#open-reset-confirmation').onclick = () => {
    const confirmation = modal({
      title: 'Confirm faculty data reset',
      body: html`<form class="form">
        <p>This permanently deletes your faculty data and every faculty member’s attendance history for subjects saved by you. This cannot be undone.</p>
        <label>Type <strong>RESET</strong> to confirm<input data-reset-confirmation autocomplete="off" maxlength="10" required></label>
        <div class="hod-file-actions"><button class="btn" type="button" data-cancel-reset>Cancel</button><button class="btn danger" type="button" data-confirm-reset disabled>Reset all faculty data</button></div>
      </form>`
    });
    const form = confirmation.el.querySelector('form');
    const input = form.querySelector('[data-reset-confirmation]');
    const confirmButton = form.querySelector('[data-confirm-reset]');
    let resetting = false;
    const updateConfirmButton = () => {
      confirmButton.disabled = input.value.trim().toUpperCase() !== 'RESET';
    };
    form.querySelector('[data-cancel-reset]').onclick = () => confirmation.close();
    input.addEventListener('input', updateConfirmButton);
    input.addEventListener('change', updateConfirmButton);
    input.addEventListener('keyup', updateConfirmButton);
    updateConfirmButton();
    requestAnimationFrame(updateConfirmButton);
    const resetData = async () => {
      if (resetting || input.value.trim().toUpperCase() !== 'RESET') return;
      resetting = true;
      confirmButton.disabled = true;
      confirmButton.textContent = 'Resetting...';
      try {
        await api('/faculty/reset-data', {
          method: 'DELETE',
          body: { confirmation: 'RESET' }
        });
        confirmation.close();
        toast('Faculty data and assignments reset');
        location.hash = '#/faculty/dashboard';
      } catch (error) {
        toast(error.message, 'error');
        resetting = false;
        confirmButton.disabled = false;
        confirmButton.textContent = 'Reset all faculty data';
      }
    };
    confirmButton.onclick = resetData;
    form.onsubmit = event => {
      event.preventDefault();
      resetData();
    };
  };
}

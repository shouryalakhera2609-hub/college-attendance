import { html } from '../js/utils.js';
import { api } from '../js/api.js';
import { toast } from '../js/components.js';

export function render(root) {
  root.innerHTML = String(html`<section class="card">
    <h2>Student Form</h2>
    <form class="form" id="student-form">
      <label>Name<input name="name" type="text" autocomplete="name" required></label>
      <label>Enrollment number<input name="enrollmentNumber" type="text" required></label>
      <label>Semester<input name="semester" type="text" required></label>
      <label>Description<textarea name="description" rows="4" required></textarea></label>
      <button class="btn primary" type="submit">Send</button>
    </form>
  </section>`);
  root.querySelector('#student-form').onsubmit = async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = 'Sending...';
    try {
      await api('/student/forms', {
        method: 'POST',
        body: Object.fromEntries(new FormData(form))
      });
      form.reset();
      toast('Form sent to your HOD');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
      button.textContent = 'Send';
    }
  };
}

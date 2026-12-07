import { api } from '../js/api.js';
import { html, fmtDate } from '../js/utils.js';
import { toast } from '../js/components.js';

const localDate = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export async function render(root) {
  const today = localDate(new Date());
  root.innerHTML = String(html`
    <section class="card">
      <div class="page-head">
        <div><h2>Bunk</h2><p class="muted">Opening ke baad ki 2nd attendance aur lunch ke baad ki 2nd attendance compare hoti hai.</p></div>
      </div>
      <label>Date<input type="date" id="bunk-date" value="${today}" max="${today}"></label>
      <label>Search class<input type="search" id="bunk-class-search" placeholder="Class name"></label>
    </section>
    <div id="bunk-results"></div>
  `);

  const dateInput = root.querySelector('#bunk-date');
  const classSearch = root.querySelector('#bunk-class-search');
  let currentBunkData = null;
  dateInput.onchange = () => load();
  classSearch.oninput = () => drawClasses();
  await load();

  function drawClasses() {
    const result = root.querySelector('#bunk-results');
    if (!currentBunkData) return;
    const data = currentBunkData;
    const query = classSearch.value.trim().toLowerCase();
    const classes = (data.classes || []).filter(item =>
      !query || item.className.toLowerCase().includes(query)
    );
    result.innerHTML = String(html`
      <section class="card">
        <h3>${fmtDate(dateInput.value)} · ${data.campus}</h3>
        <p class="muted">Lunch: ${data.lunchStart} - ${data.lunchEnd}</p>
        ${classes.length ? html`
          <div class="rows">
            ${classes.map(item => html`
              <details class="row">
                <summary>
                  <span><b>${item.className}</b></span>
                  <span>${item.bunkCount} student${item.bunkCount === 1 ? '' : 's'} missing · Before lunch lecture ${item.morningPeriod || '-'}: ${item.morningPresentCount} present · After lunch lecture ${item.afternoonPeriod || '-'}: ${item.afternoonPresentCount} present</span>
                </summary>
                ${item.bunkCount ? html`
                  <div class="bunk-student-list">
                    ${item.students.map((student, index) => html`
                      <div class="row">
                        <span><b>${index + 1}. ${student.rollNo || student.instId || '-'}</b></span>
                        <span>${student.name || 'Unknown student'}</span>
                      </div>
                    `)}
                  </div>
                ` : html`<p class="muted">No bunk students found for this class.</p>`}
              </details>
            `)}
          </div>
        ` : html`<div class="empty"><strong>No matching classes found</strong></div>`}
      </section>
    `);
  }

  async function load() {
    const date = dateInput.value;
    if (!date) return;
    const result = root.querySelector('#bunk-results');
    try {
      currentBunkData = await api(`/hod/bunk?date=${encodeURIComponent(date)}`);
      drawClasses();
    } catch (error) {
      toast(error.message, 'error');
      result.innerHTML = String(html`<section class="alert warn">${error.message}</section>`);
    }
  }
}

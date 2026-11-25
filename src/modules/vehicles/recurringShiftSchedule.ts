import type { Driver, Vehicle } from '../../types';
import { getShiftTimeRange, hasRecurringShiftSchedule } from '../../services/shiftService';
import { escapeHtml } from '../../utils/exportUtils';
import { buildLetterheadDocument, getDocTitleBarHtml } from '../../utils/letterhead';
import { getPrintLanguage, type PrintLanguage } from '../../utils/printI18n';
import { appendSessionToken } from '../../services/dataService';

const ROWS_PER_PAGE = 4;

export interface RecurringShiftRow {
  vehicle: Vehicle;
  vehicleName: string;
  dayDriverName: string;
  nightDriverName: string;
  dayTime: string;
  nightTime: string;
  dayDriver?: Driver;
  nightDriver?: Driver;
}

export function getRecurringShiftRows(vehicles: Vehicle[], drivers: Driver[]): RecurringShiftRow[] {
  const driverMap = new Map(drivers.map((driver) => [driver.id, driver]));
  const driverName = (id?: string) => id ? (driverMap.get(id)?.fullName || id) : 'غير معين';

  return vehicles.filter(hasRecurringShiftSchedule).map((vehicle) => {
    const day = getShiftTimeRange('day_shift', vehicle.dayShiftStartTime);
    const night = getShiftTimeRange('night_shift', vehicle.dayShiftStartTime);
    return {
      vehicle,
      vehicleName: `${vehicle.make} ${vehicle.model} (${vehicle.plateNumber})`,
      dayDriverName: driverName(vehicle.dayDriverId),
      nightDriverName: driverName(vehicle.nightDriverId),
      dayDriver: vehicle.dayDriverId ? driverMap.get(vehicle.dayDriverId) : undefined,
      nightDriver: vehicle.nightDriverId ? driverMap.get(vehicle.nightDriverId) : undefined,
      dayTime: `${day.startTime} - ${day.endTime}`,
      nightTime: `${night.startTime} - ${night.endTime}`,
    };
  });
}

export function formatShiftTime12(time: string, language: PrintLanguage = 'ar'): string {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) return time;
  const hour = Number(match[1]);
  const period = language === 'en' ? (hour < 12 ? 'AM' : 'PM') : (hour < 12 ? 'صباحاً' : 'مساءً');
  return `${String(hour % 12 || 12).padStart(2, '0')}:${match[2]} ${period}`;
}

function formatShiftRange(range: string, language: PrintLanguage): string {
  return range.split(' - ').map((time) => formatShiftTime12(time, language)).join(' — ');
}

function driverCell(name: string, driver: Driver | undefined, language: PrintLanguage): string {
  const placeholder = language === 'en' ? '?' : '؟';
  const initials = name === 'غير معين' || name === 'Unassigned' ? placeholder : name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  const rawPhoto = (driver?.photoUrl || driver?.avatar || '').trim();
  const safePhoto = /^(?:https?:\/\/|\/(?!\/)|blob:|data:image\/(?:png|jpeg|gif|webp);base64,)/i.test(rawPhoto)
    ? appendSessionToken(rawPhoto) : '';
  const photo = safePhoto
    ? `<img src="${escapeHtml(safePhoto)}" alt="" onerror="this.style.display='none'">` : '';
  return `<div class="shift-driver"><span class="shift-avatar"><span>${escapeHtml(initials || placeholder)}</span>${photo}</span>
    <span class="shift-name">${escapeHtml(name)}</span></div>`;
}

const PAGINATE_SCHEDULE_SCRIPT = `
(function () {
  var sourceRows;
  var note;
  var warned = false;
  var mmToPx = 96 / 25.4;

  function fits(element, sheet) {
    var style = window.getComputedStyle(sheet);
    var height = parseFloat(style.getPropertyValue('--lh-h'));
    var footer = parseFloat(style.getPropertyValue('--lh-foot'));
    return element.getBoundingClientRect().bottom <= sheet.getBoundingClientRect().top + (height - footer - 2) * mmToPx;
  }

  function splitOversizedRow(row) {
    var selectors = ['.vehicle-cell .shift-vehicle-name', '.day-cell .shift-name', '.night-cell .shift-name'];
    var pieces = selectors.map(function (selector) {
      var text = Array.from(row.querySelector(selector).textContent || '');
      var chunks = [];
      while (text.length) {
        var end = Math.min(80, text.length);
        if (end < text.length) {
          for (var position = end - 1; position >= Math.max(1, end - 20); position--) {
            if (/\\s/.test(text[position])) {
              end = position + 1;
              break;
            }
          }
        }
        chunks.push(text.splice(0, end).join(''));
      }
      return chunks;
    });
    var count = Math.max.apply(null, pieces.map(function (chunks) { return chunks.length; }));
    if (count < 2) return [];
    var reference = Array.from(row.getAttribute('data-vehicle-reference') || '');
    var referenceLabel = reference.slice(0, 40).join('') + (reference.length > 40 ? '…' : '');
    return Array.from({ length: count }, function (_, index) {
      var part = row.cloneNode(true);
      selectors.forEach(function (selector, field) {
        part.querySelector(selector).textContent = pieces[field][index] || '—';
      });
      part.querySelectorAll('.shift-vehicle-reference').forEach(function (label) { label.remove(); });
      if (index || row.classList.contains('shift-row-continuation')) {
        part.classList.add('shift-row-continuation');
        if (referenceLabel) {
          var label = document.createElement('span');
          label.className = 'shift-vehicle-reference';
          label.textContent = referenceLabel;
          part.querySelector('.vehicle-cell').prepend(label);
        }
      }
      return part;
    });
  }

  function paginate() {
    var sheets = Array.from(document.querySelectorAll('.lh-sheet.lh-paged'));
    if (!sheets.length) return;
    if (!sourceRows) {
      sourceRows = sheets.flatMap(function (sheet) {
        return Array.from(sheet.querySelectorAll('.shift-table tbody tr'));
      });
      note = document.querySelector('.shift-note');
    }

    sheets.forEach(function (sheet) {
      sheet.querySelector('.shift-table tbody').replaceChildren();
    });
    if (note) note.remove();
    sheets.slice(1).forEach(function (sheet) { sheet.remove(); });

    var sheet = sheets[0];
    sheet.classList.remove('shift-unbounded', 'shift-note-only');
    var template = sheet.cloneNode(true);
    var tbody = sheet.querySelector('.shift-table tbody');
    var pending = sourceRows.slice();

    function nextPage() {
      var next = template.cloneNode(true);
      sheet.after(next);
      sheet = next;
      tbody = sheet.querySelector('.shift-table tbody');
    }

    while (pending.length) {
      var row = pending.shift();
      tbody.appendChild(row);
      if (tbody.rows.length > ${ROWS_PER_PAGE} || !fits(row, sheet)) {
        tbody.removeChild(row);
        if (tbody.rows.length) nextPage();
        tbody.appendChild(row);
        if (!fits(row, sheet)) {
          tbody.removeChild(row);
          var parts = splitOversizedRow(row);
          if (parts.length) {
            for (var i = parts.length - 1; i >= 0; i--) pending.unshift(parts[i]);
            continue;
          }
          sheet.classList.add('shift-unbounded');
          tbody.appendChild(row);
          console.error('The shift row is too tall for the selected print settings.');
          if (!warned) {
            warned = true;
            window.alert(document.documentElement.lang === 'en'
              ? 'A shift row is too tall for this page. Check the paper size and print scale.'
              : 'أحد صفوف الورديات أكبر من الصفحة. تحقق من حجم الورق ومقياس الطباعة.');
          }
        }
      }
    }

    if (note) {
      sheet.querySelector('.lh-body').appendChild(note);
      if (!fits(note, sheet)) {
        note.remove();
        if (tbody.rows.length > 1) {
          var lastRow = tbody.lastElementChild;
          lastRow.remove();
          nextPage();
          tbody.appendChild(lastRow);
        } else {
          nextPage();
        }
        if (!tbody.rows.length) sheet.classList.add('shift-note-only');
        sheet.querySelector('.lh-body').appendChild(note);
        if (!fits(note, sheet)) {
          note.remove();
          nextPage();
          sheet.classList.add('shift-note-only');
          sheet.querySelector('.lh-body').appendChild(note);
        }
      }
    }

    var pages = Array.from(document.querySelectorAll('.lh-sheet.lh-paged'));
    var english = document.documentElement.lang === 'en';
    pages.forEach(function (page, index) {
      page.querySelector('.lh-titlebar h1').textContent = english
        ? 'Permanent Recurring Shift Schedule' + (index ? ' (continued)' : '')
        : 'الجدول الدائم المتكرر للورديات' + (index ? ' (تابع)' : '');
      page.querySelector('.lh-ref-badge').textContent = english
        ? 'Page ' + (index + 1) + ' of ' + pages.length
        : 'صفحة ' + (index + 1) + ' من ' + pages.length;
    });
  }

  window.addEventListener('load', function () {
    paginate();
    if (document.fonts) document.fonts.ready.then(paginate);
  });
  window.addEventListener('beforeprint', paginate);
})();
`;

export function buildRecurringShiftPrintHtml(rows: RecurringShiftRow[], language: PrintLanguage = getPrintLanguage()): string {
  const isEn = language === 'en';
  const chunks: RecurringShiftRow[][] = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_PAGE) {
    chunks.push(rows.slice(i, i + ROWS_PER_PAGE));
  }
  if (chunks.length === 0) chunks.push([]);

  const totalPages = chunks.length;
  const title = isEn ? 'Permanent Recurring Shift Schedule' : 'الجدول الدائم المتكرر للورديات';
  const subtitle = isEn ? 'Recurring daily vehicle and driver shift times' : 'مواعيد المركبات والسائقين المتكررة يوميًا';
  const note = `<p class="lh-note shift-note" style="margin-top:10px;">${isEn
    ? 'This schedule repeats daily and each shift lasts 12 hours. Daily operation records are separate from this schedule.'
    : 'يتكرر هذا الجدول يوميًا، وتستغرق كل وردية 12 ساعة. سجلات التشغيل اليومية منفصلة عن هذا الجدول.'}</p>`;
  const bodyPages = chunks.map((chunk, index) => {
    const isLast = index === totalPages - 1;
    return `
      ${getDocTitleBarHtml({
        title: `${title}${index ? (isEn ? ' (continued)' : ' (تابع)') : ''}`,
        subtitle,
        ref: isEn ? `Page ${index + 1} of ${totalPages}` : `صفحة ${index + 1} من ${totalPages}`,
        language,
      })}
      <table class="shift-table">
        <thead><tr>
          <th class="vehicle-heading">${isEn ? 'Vehicle' : 'المركبة'}</th><th class="day-heading">${isEn ? 'Morning Shift' : 'دوام صباحي'}</th>
          <th class="night-heading">${isEn ? 'Evening Shift' : 'دوام مسائي'}</th><th class="repeat-heading">${isEn ? 'Repeat' : 'التكرار'}</th>
        </tr></thead>
        <tbody>${chunk.map((row) => `<tr data-vehicle-reference="${escapeHtml(String(row.vehicle.plateNumber ?? ''))}">
          <td class="vehicle-cell"><span class="shift-vehicle-name">${escapeHtml(row.vehicleName)}</span></td>
          <td class="day-cell">${driverCell(isEn && row.dayDriverName === 'غير معين' ? 'Unassigned' : row.dayDriverName, row.dayDriver, language)}<div class="shift-time" dir="${isEn ? 'ltr' : 'rtl'}">${escapeHtml(formatShiftRange(row.dayTime, language))}</div></td>
          <td class="night-cell">${driverCell(isEn && row.nightDriverName === 'غير معين' ? 'Unassigned' : row.nightDriverName, row.nightDriver, language)}<div class="shift-time" dir="${isEn ? 'ltr' : 'rtl'}">${escapeHtml(formatShiftRange(row.nightTime, language))}</div></td>
          <td class="repeat-cell"><span>${isEn ? 'Daily' : 'يوميًا'}</span></td>
        </tr>`).join('')}</tbody>
      </table>
      ${isLast ? note : ''}
    `;
  });
  const bodyHtml = bodyPages.join('');
  const extraCss = `
    .shift-table { width:100%; table-layout:fixed; border-collapse:collapse; margin:0 0 8px; font-size:14px; }
    .shift-table thead { display:table-header-group; }
    .shift-table th { padding:8px 10px; text-align:start; color:#fff; font-size:14px; font-weight:800; border:1px solid #fff; }
    .vehicle-heading { width:25%; background:#162b49; }
    .day-heading { width:32%; background:#b46a08; }
    .night-heading { width:32%; background:#414f91; }
    .repeat-heading { width:11%; background:#162b49; }
    .shift-table td { padding:8px 10px; border:1px solid #dbe4ee; vertical-align:middle; overflow-wrap:anywhere; }
    .shift-table tr { break-inside:avoid; page-break-inside:avoid; }
    .vehicle-cell { font-weight:800; color:#162b49; background:#f4f7fb; }
    .day-cell { background:#fff8e9; color:#784000; }
    .night-cell { background:#f0f3ff; color:#303e80; }
    .repeat-cell { background:#f4f7fb; text-align:center; font-weight:700; color:#475569; }
    .repeat-cell span { background:#e2e8f0; border-radius:12px; padding:3px 8px; }
    .shift-driver { display:flex; align-items:center; gap:8px; }
    .shift-avatar { position:relative; flex:none; width:34px; height:34px; border-radius:50%; overflow:hidden; background:#fff; border:1px solid #cbd5e1; display:flex; align-items:center; justify-content:center; font-weight:800; color:#475569; }
    .shift-avatar img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; background:#fff; }
    .shift-name { min-width:0; overflow-wrap:anywhere; font-weight:800; font-size:14.5px; }
    .shift-time { margin-top:5px; font-weight:800; font-size:13px; unicode-bidi:plaintext; }
    .shift-row-continuation .shift-vehicle-name::before { content:'↳ '; }
    .shift-vehicle-reference { display:block; font-size:11px; color:#475569; }
    .shift-note-only .shift-table { display:none; }
    @media print { .lh-sheet.lh-paged.shift-unbounded { height:auto; overflow:visible; } }
  `;
  return buildLetterheadDocument({
    title,
    bodyHtml,
    bodyPages,
    orientation: 'landscape',
    language,
    documentScript: PAGINATE_SCHEDULE_SCRIPT,
    toolbarHtml: `
      <button class="lh-btn" onclick="window.print()">🖨️ ${isEn ? 'Print Schedule' : 'طباعة الجدول'} (Ctrl + P)</button>
      <button class="lh-btn secondary" onclick="window.close()">${isEn ? 'Close Window' : 'إغلاق النافذة'}</button>
    `,
    extraCss,
  });
}

/** Fit each driver's report inside its letterhead without dropping any content. */
export function fitPerformancePrintPages(document: Document, language = document.documentElement.lang): void {
  const message = language === 'en'
    ? 'Could not fit the performance report on the page.'
    : 'تعذر تنسيق تقرير الأداء داخل الصفحة.';
  // Previously archived reports have no fit frame and must remain unchanged.
  for (const frame of Array.from(document.querySelectorAll<HTMLElement>('.perf-fit-frame'))) {
    const content = frame.querySelector<HTMLElement>(':scope > .perf-fit-content');
    if (!content) throw new Error(message);
    content.style.transform = 'none';
    const width = frame.clientWidth;
    const height = frame.clientHeight;
    const contentWidth = Math.max(content.clientWidth, content.scrollWidth);
    const contentHeight = Math.max(content.clientHeight, content.scrollHeight);
    if (width <= 2 || height <= 2 || contentWidth <= 0 || contentHeight <= 0) throw new Error(message);
    const scale = Math.min(1, (width - 2) / contentWidth, (height - 2) / contentHeight);
    if (!Number.isFinite(scale) || scale <= 0) throw new Error(message);
    content.style.transform = `scale(${scale})`;
    const bounds = frame.getBoundingClientRect();
    const required = content.querySelectorAll('.perf-name-part, .perf-context-part, .perf-filter-text, tr[data-performance-record-id], .perf-detail-text, .perf-page-number');
    for (const item of Array.from(required)) {
      const box = item.getBoundingClientRect();
      if (box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1 ||
          box.left < bounds.left - 1 || box.right > bounds.right + 1) throw new Error(message);
    }
  }
}

/** Freeze the fitted scale in the HTML so script-disabled archived reports retain the layout. */
export function fitPerformancePrintHtml(html: string, language: 'ar' | 'en'): string {
  const message = language === 'en' ? 'Could not prepare the performance report.' : 'تعذر إعداد تقرير الأداء للطباعة.';
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-100000px;top:0;width:210mm;height:297mm;visibility:hidden;pointer-events:none;border:0';
  document.body.appendChild(frame);
  try {
    const printable = frame.contentDocument;
    if (!printable) throw new Error(message);
    printable.open();
    printable.write(html);
    printable.close();
    if (!printable.querySelector('.perf-fit-frame')) throw new Error(message);
    fitPerformancePrintPages(printable, language);
    return `<!DOCTYPE html>\n${printable.documentElement.outerHTML}`;
  } finally {
    frame.remove();
  }
}

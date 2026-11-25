const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
const MAX_BRAND_IMAGE_BYTES = 1_000_000;
const SVG_NS = 'http://www.w3.org/2000/svg';

async function loadBrandImage(url: string, language: 'ar' | 'en'): Promise<{ dataUrl: string; width: number; height: number }> {
  const tx = (ar: string, en: string) => language === 'ar' ? ar : en;
  const resolved = new URL(url, window.location.href);
  if (resolved.origin !== window.location.origin) {
    throw new Error(tx('تعذر حفظ الهوية: صورة الورقة ليست من الموقع نفسه.', 'The letterhead image is not hosted on this site.'));
  }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(resolved.href, { signal: controller.signal, credentials: 'same-origin' });
    if (!response.ok) throw new Error(tx(`تعذر تحميل صورة الهوية (${response.status}).`, `Could not load the letterhead image (${response.status}).`));
    const image = await response.blob();
    if (!/^image\/(?:png|jpeg|webp)$/.test(image.type) || image.size === 0 || image.size > MAX_BRAND_IMAGE_BYTES) {
      throw new Error(tx('صورة الهوية غير صالحة أو يتجاوز حجمها الحد المسموح.', 'The letterhead image is invalid or too large.'));
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string'
        ? resolve(reader.result) : reject(new Error(tx('تعذر قراءة صورة الهوية.', 'Could not read the letterhead image.')));
      reader.onerror = () => reject(new Error(tx('تعذر قراءة صورة الهوية.', 'Could not read the letterhead image.')));
      reader.readAsDataURL(image);
    });
    const decoded = new Image();
    decoded.src = dataUrl;
    try {
      await decoded.decode();
    } catch {
      throw new Error(tx('صورة الهوية غير صالحة.', 'The letterhead image is invalid.'));
    }
    if (!decoded.naturalWidth || !decoded.naturalHeight) {
      throw new Error(tx('صورة الهوية غير صالحة.', 'The letterhead image is invalid.'));
    }
    return { dataUrl, width: decoded.naturalWidth, height: decoded.naturalHeight };
  } finally {
    window.clearTimeout(timeout);
  }
}

/** Freeze the letterhead once per report instead of duplicating its images on every page. */
export async function embedPerformanceArchiveAssets(html: string, language: 'ar' | 'en'): Promise<string> {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const names = ['header', 'footer', 'watermark'] as const;
  const layers = names.map((name) => {
    const elements = Array.from(document.querySelectorAll<HTMLImageElement>(`img.lh-${name}`));
    const url = elements[0]?.getAttribute('src');
    if (!url || elements.some((element) => element.getAttribute('src') !== url)) {
      throw new Error(language === 'ar' ? 'تعذر العثور على صور الهوية في التقرير.' : 'The report is missing its letterhead images.');
    }
    return { name, elements, url };
  });
  const images = await Promise.all(layers.map((layer) => loadBrandImage(layer.url, language)));
  const definitions = document.createElementNS(SVG_NS, 'svg');
  definitions.setAttribute('aria-hidden', 'true');
  definitions.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden');
  const defs = document.createElementNS(SVG_NS, 'defs');
  definitions.appendChild(defs);
  layers.forEach((layer, index) => {
    const image = images[index];
    const id = `performance-archive-${layer.name}`;
    const source = document.createElementNS(SVG_NS, 'image');
    source.setAttribute('id', id);
    source.setAttribute('width', String(image.width));
    source.setAttribute('height', String(image.height));
    source.setAttribute('href', image.dataUrl);
    defs.appendChild(source);
    for (const element of layer.elements) {
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', element.getAttribute('class') || '');
      svg.setAttribute('viewBox', `0 0 ${image.width} ${image.height}`);
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.setAttribute('aria-hidden', 'true');
      const use = document.createElementNS(SVG_NS, 'use');
      use.setAttribute('href', `#${id}`);
      svg.appendChild(use);
      element.replaceWith(svg);
    }
  });
  document.body.insertBefore(definitions, document.body.firstChild);
  for (const style of Array.from(document.querySelectorAll('style'))) {
    let css = (style.textContent || '').replace(/@import url\([^)]*\);/g, '');
    for (const layer of layers) css = css.split(layer.url).join(TRANSPARENT_PIXEL);
    style.textContent = css;
  }
  return `<!DOCTYPE html>\n${document.documentElement.outerHTML}`;
}

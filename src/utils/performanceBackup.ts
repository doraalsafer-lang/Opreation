const ASSET_KEY = '__driver_performance_report_assets';
const ASSET_PREFIX = 'fleetops-performance-asset:';
const embeddedAsset = /(<image\b[^>]*\bid="performance-archive-(?:header|footer|watermark)"[^>]*\bhref=")(data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+)(")/g;
const storedAsset = /(<image\b[^>]*\bid="performance-archive-(?:header|footer|watermark)"[^>]*\bhref=")fleetops-performance-asset:(\d+)(")/g;

/** Store shared letterhead artwork only once in a cloud backup; exported reports remain self-contained. */
export function packPerformanceArchiveAssets(payload: Record<string, unknown[]>): Record<string, unknown[]> {
  const reports = payload.driver_performance_reports;
  const assets: string[] = [];
  const indexes = new Map<string, number>();
  const packReport = (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        typeof (value as Record<string, unknown>).contentHtml !== 'string') {
      throw new Error('بيانات أحد تقارير الأداء غير صالحة للنسخ الاحتياطي.');
    }
    const report = value as Record<string, unknown>;
    const contentHtml = (report.contentHtml as string).replace(embeddedAsset, (_match, before: string, data: string, after: string) => {
      let index = indexes.get(data);
      if (index === undefined) {
        index = assets.length;
        indexes.set(data, index);
        assets.push(data);
      }
      return `${before}${ASSET_PREFIX}${index}${after}`;
    });
    return { ...report, contentHtml };
  };
  const packed = reports?.map(packReport);
  const trash = payload.recycle_bin?.map((value) => transformTrashedReport(value, packReport));
  if (!assets.length) return payload;
  return { ...payload, ...(packed ? { driver_performance_reports: packed } : {}),
    ...(trash ? { recycle_bin: trash } : {}), [ASSET_KEY]: assets };
}

function transformTrashedReport(value: unknown, transform: (report: unknown) => Record<string, unknown>): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const item = value as Record<string, unknown>;
  if (item.originalCollection !== 'driver_performance_reports') return value;
  if (typeof item.performanceContentHtml === 'string') {
    return { ...item, performanceContentHtml: transform({ contentHtml: item.performanceContentHtml }).contentHtml };
  }
  if (typeof item.payload !== 'string') return value;
  let report: unknown;
  try {
    report = JSON.parse(item.payload);
  } catch {
    throw new Error('بيانات تقرير الأداء في سلة المحذوفات غير صالحة للنسخ الاحتياطي.');
  }
  // Only rewrite canonical JSON, so the backup checksum and restored payload remain byte-for-byte identical.
  if (JSON.stringify(report) !== item.payload) return value;
  return { ...item, payload: JSON.stringify(transform(report)) };
}

export function unpackPerformanceArchiveAssets(payload: Record<string, unknown[]>): Record<string, unknown[]> {
  const assets = payload[ASSET_KEY];
  if (assets === undefined) return payload;
  if (!Array.isArray(assets) || assets.some((asset) =>
    typeof asset !== 'string' || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(asset))) {
    throw new Error('صور هوية تقارير الأداء في النسخة الاحتياطية غير صالحة.');
  }
  const reports = payload.driver_performance_reports;
  if (reports !== undefined && !Array.isArray(reports)) throw new Error('تقارير الأداء في النسخة الاحتياطية غير صالحة.');
  const restoreReport = (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        typeof (value as Record<string, unknown>).contentHtml !== 'string') {
      throw new Error('بيانات أحد تقارير الأداء في النسخة الاحتياطية غير صالحة.');
    }
    const report = value as Record<string, unknown>;
    const contentHtml = (report.contentHtml as string).replace(storedAsset, (_match, before: string, rawIndex: string, after: string) => {
      const index = Number(rawIndex);
      const asset = assets[index];
      if (typeof asset !== 'string') throw new Error('صورة هوية مطلوبة مفقودة من النسخة الاحتياطية.');
      return `${before}${asset}${after}`;
    });
    if (contentHtml.includes(`href="${ASSET_PREFIX}`)) {
      throw new Error('مرجع صورة هوية في النسخة الاحتياطية غير صالح.');
    }
    return { ...report, contentHtml };
  };
  const restored = reports?.map(restoreReport);
  const trash = payload.recycle_bin?.map((value) => transformTrashedReport(value, restoreReport));
  const { [ASSET_KEY]: _assets, ...rest } = payload;
  return { ...rest, ...(restored ? { driver_performance_reports: restored } : {}), ...(trash ? { recycle_bin: trash } : {}) };
}

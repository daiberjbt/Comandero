/** Local presentation only. No network, storage mutation or filtering of the input. */
export const RECEIPTS_PER_PAGE = 10;
export function paginateReceipts<T>(receipts: readonly T[], requestedPage: number) {
  const total = receipts.length;
  const pageCount = Math.max(1, Math.ceil(total / RECEIPTS_PER_PAGE));
  const page = Math.max(1, Math.min(pageCount, Number.isFinite(requestedPage) ? Math.trunc(requestedPage) : 1));
  const offset = (page - 1) * RECEIPTS_PER_PAGE;
  const items = receipts.slice(offset, offset + RECEIPTS_PER_PAGE);
  return {
    items, total, pageCount, page,
    first: total === 0 ? 0 : offset + 1,
    last: offset + items.length,
    hasPrevious: page > 1,
    hasNext: page < pageCount,
  };
}

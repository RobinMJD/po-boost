// A PO's own PDF in VDoc (1.95), opened in a new tab: found on click (lib/vdoc/service.js poPdf), connecting first when
// VDoc asks for a sign-in, and saying why when there is none to open.
import { t, errorText } from '../lib/i18n.js';
import { toast, confirmDialog } from './components.js';
import { openExternal } from './open.js';

export const canOpenPoPdf = (ctx, number) => !!ctx.vdoc?.canRead && /^\d+$/.test(String(number ?? ''));

// The POs being looked for: a second click waits for the first.
const looking = new Set();

// VDoc's own sign-in (lib/vdoc/connect.js): true once VDoc answers, false once its tab is closed, null while it asks for
// more than a sign-in (said at the top of the page).
export async function connectVdoc(ctx) {
  let end = null;
  ctx.connectVdoc({ wait: true }).then((ok) => { end = !!ok; }, () => { end = false; });
  while (end === null && !ctx.vdocConnect.state?.need) await new Promise((resolve) => setTimeout(resolve, 300));
  return end;
}

const notFound = (res) => (res.filtered ? 'vd.pdfFiltered' : res.paged ? 'vd.pdfPaged' : res.invoices ? 'vd.pdfNotInvoiced' : 'vd.pdfNotFound');
const reason = (res, po) => (res.status === 'not_found' ? t(notFound(res), { po })
  : res.status === 'no_pdf' ? t('vd.pdfNone', { po })
    : res.status === 'signed_out' ? t('vd.pdfSignedOut')
      : t('vd.pdfFailed', { why: errorText(res) }));

// `announce`: say it is being looked for (a menu item has no button left to turn).
export async function openPoPdf(ctx, { number, company = '' }, { announce = false } = {}) {
  const po = String(number);
  if (looking.has(po)) return;
  looking.add(po);
  try {
    if (announce) toast(t('vd.pdfReading', { po }), 'info', 6000);
    let res = await ctx.vdoc.poPdf(po, { company });
    if (res.status === 'signed_out' && ctx.vdocConnect) {
      toast(t('vd.pdfConnecting'), 'info', 8000);
      const connected = await connectVdoc(ctx);
      if (connected === null) {
        toast(t('vd.pdfNeed'), 'bad', 9000);
        return;
      }
      if (connected) res = await ctx.vdoc.poPdf(po, { company });
    }
    if (res.status === 'ok') {
      if (!res.unsure || await confirmDialog({
        title: t('vd.pdfCheckTitle'),
        text: res.name ? t('vd.pdfCheck', { po, name: res.name }) : t('vd.pdfCheckNoName', { po }),
        confirmLabel: t('vd.pdfOpen'),
      })) openExternal(res.url);
    } else toast(reason(res, po), res.status === 'not_found' || res.status === 'no_pdf' ? 'info' : 'bad', 10000);
  } finally {
    looking.delete(po);
  }
}

// The row menus' item (null without VDoc or a PO number).
export function poPdfItem(ctx, o) {
  if (!canOpenPoPdf(ctx, o?.number)) return null;
  return { id: 'po-pdf', iconName: 'file', label: t('vd.pdf'), onSelect: () => openPoPdf(ctx, o, { announce: true }) };
}

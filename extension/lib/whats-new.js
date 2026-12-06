// What changed in each version, newest first, as Home shows it (texts in lib/i18n.js, "wn." keys).
export const WHATS_NEW = Object.freeze([
  { version: '1.64.1', items: ['wn.1641.faster', 'wn.1641.safer'] },
  { version: '1.64.0', items: ['wn.1640.org', 'wn.1640.demo'] },
  { version: '1.63.0', items: ['wn.1630.renew'] },
  { version: '1.62.0', items: ['wn.1620.shared', 'wn.1620.tabs'] },
  { version: '1.61.0', items: ['wn.1610.safer'] },
  { version: '1.60.0', items: ['wn.1600.settings'] },
  { version: '1.59.0', items: ['wn.1590.rate'] },
  { version: '1.58.0', items: ['wn.1580.yearEnd'] },
  { version: '1.57.0', items: ['wn.1570.alerts'] },
  { version: '1.56.0', items: ['wn.1560.locks'] },
  { version: '1.55.0', items: ['wn.1550.notes'] },
  { version: '1.54.0', items: ['wn.1540.hours'] },
  { version: '1.53.0', items: ['wn.1530.days'] },
  { version: '1.52.0', items: ['wn.1520.closed', 'wn.1520.accruals'] },
  { version: '1.51.0', items: ['wn.1510.history'] },
  { version: '1.50.0', items: ['wn.1500.days'] },
  { version: '1.49.0', items: ['wn.1490.receipts', 'wn.1490.wait'] },
  { version: '1.48.0', items: ['wn.1480.locked', 'wn.1480.units'] },
  { version: '1.47.1', items: ['wn.1471.receipts', 'wn.1471.safer'] },
  { version: '1.47.0', items: ['wn.1470.covered'] },
  { version: '1.46.0', items: ['wn.1460.export'] },
  { version: '1.45.0', items: ['wn.1450.mask'] },
  { version: '1.44.3', items: ['wn.1443.calm', 'wn.1443.startOver'] },
  { version: '1.44.2', items: ['wn.1442.attachments'] },
  { version: '1.44.1', items: ['wn.1441.years'] },
  { version: '1.44.0', items: ['wn.1440.signin', 'wn.1440.budgets', 'wn.1440.room'] },
  { version: '1.43.0', items: ['wn.1430.managed', 'wn.1430.filter'] },
  { version: '1.42.0', items: ['wn.1420.name'] },
  { version: '1.41.0', items: ['wn.1410.amount'] },
  { version: '1.40.0', items: ['wn.1400.store'] },
  { version: '1.39.0', items: ['wn.1390.crash'] },
  { version: '1.38.0', items: ['wn.1380.look', 'wn.1380.po'] },
  { version: '1.37.0', items: ['wn.1370.lastMonth'] },
  { version: '1.36.0', items: ['wn.1360.receipts', 'wn.1360.refused', 'wn.1360.head'] },
  { version: '1.35.0', items: ['wn.1350.list', 'wn.1350.year', 'wn.1350.look', 'wn.1350.locks'] },
  { version: '1.34.0', items: ['wn.1340.cover', 'wn.1340.home'] },
  { version: '1.33.0', items: ['wn.1330.search', 'wn.1330.open'] },
  { version: '1.32.0', items: ['wn.1320.choose', 'wn.1320.attach'] },
  { version: '1.31.0', items: ['wn.1310.renew', 'wn.1310.toRenew', 'wn.1310.like'] },
  { version: '1.30.0', items: ['wn.1300.batch', 'wn.1300.last', 'wn.1300.safe'] },
  { version: '1.29.0', items: ['wn.1290.select', 'wn.1290.actions', 'wn.1290.undo'] },
  { version: '1.28.0', items: ['wn.1280.facts', 'wn.1280.receive', 'wn.1280.order'] },
  { version: '1.27.0', items: ['wn.1270.open', 'wn.1270.month', 'wn.1270.receive'] },
  { version: '1.26.0', items: ['wn.1260.button', 'wn.1260.start', 'wn.1260.wizard', 'wn.1260.copy', 'wn.1260.page'] },
  { version: '1.25.0', items: ['wn.1250.columns', 'wn.1250.kept'] },
  { version: '1.24.0', items: ['wn.1240.stages', 'wn.1240.cells', 'wn.1240.closed'] },
  { version: '1.23.0', items: ['wn.1230.reports', 'wn.1230.pack', 'wn.1230.export'] },
  { version: '1.22.0', items: ['wn.1220.budgets', 'wn.1220.vdoc', 'wn.1220.alerts'] },
  { version: '1.21.0', items: ['wn.1210.months', 'wn.1210.mark', 'wn.1210.page'] },
  { version: '1.20.0', items: ['wn.1200.analysis', 'wn.1200.drill', 'wn.1200.links'] },
  { version: '1.19.0', items: ['wn.1190.overview', 'wn.1190.watch', 'wn.1190.ledger'] },
  { version: '1.18.0', items: ['wn.1180.sort', 'wn.1180.month', 'wn.1180.due'] },
  { version: '1.17.0', items: ['wn.1170.receipts', 'wn.1170.check', 'wn.1170.safe'] },
  { version: '1.16.0', items: ['wn.1160.views', 'wn.1160.features', 'wn.1160.settings'] },
  { version: '1.15.0', items: ['wn.1150.rows', 'wn.1150.menu', 'wn.1150.drafts'] },
  { version: '1.14.0', items: ['wn.1140.home', 'wn.1140.menu', 'wn.1140.filters'] },
]);

const parts = (v) => String(v).split('.').map((n) => Number(n) || 0);
const newer = (a, b) => {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

// The entries of `version` and before, newest first (a development build may run a version not listed yet).
export const whatsNew = (version) => WHATS_NEW.filter((e) => !newer(e.version, version));

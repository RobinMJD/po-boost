// How long "Export for companion" takes to read its POs (1.82): made-up POs over three companies in the local Talentia
// mock, each request answered after a delay, read by PO Boost's service in Node (no browser): the first export, then the
// same export again with nothing changed in Talentia, then again with a few POs changed. Nothing is written anywhere.
// Run: node scripts/perf-export.mjs [inScope=150] [latencyMs=60] [others=300]   (from po-boost/dev)
import '../mock-talentia/fixtures.mjs';
import { startMockTalentia } from '../mock-talentia/server.mjs';
import { TalentiaService } from '../../extension/lib/talentia/service.js';
import { collectSnapshot, exportOrders } from '../../extension/lib/companion-snapshot.js';
import { todayIso } from '../../extension/lib/format.js';

const IN_SCOPE = Number(process.argv[2] || 150);
const LATENCY = Number(process.argv[3] || 60);
const OTHERS = Number(process.argv[4] || 300);
const COMPANIES = ['999001', '999002', '999003'];
const daysAgo = (n) => todayIso(new Date(Date.now() - n * 864e5));
const per = Math.ceil(IN_SCOPE / COMPANIES.length);
const orders = COMPANIES.flatMap((company, c) => [
  ...Array.from({ length: per }, (_, i) => {
    const kind = i % 3;
    return {
      numeroEngagement: String(910000 + c * 10000 + i), fkSociete: company, libelle: `Service ${company}-${i} - made-up`, fkFournisseur: 'SUP-TEST-1',
      statusEngagement: kind === 0 ? '2' : '3', isSolde: kind === 2 ? 'true' : 'false', montantEngage: 10000, montantReception: kind === 0 ? 2000 : 10000,
      dateEngagement: daysAgo(90), dateReception: daysAgo(20), receptionBy: 'jdoe',
      lines: [{ quantite: 10, prixUnitaire: 1000, fkUniteOeuvre: 'J', montantReceptionne: kind === 0 ? 2000 : 10000, quantiteReceptionne: kind === 0 ? 2 : 10 }],
      receipts: kind === 0 ? [{ amount: 2000, date: daysAgo(20) }] : [{ amount: 6000, date: daysAgo(50) }, { amount: 4000, date: daysAgo(20) }],
    };
  }),
  ...Array.from({ length: OTHERS }, (_, i) => ({
    numeroEngagement: String(960000 + c * 10000 + i), fkSociete: company, libelle: `Other ${company}-${i}`, fkFournisseur: 'SUP-TEST-2', statusEngagement: '3',
    isSolde: i % 2 ? 'true' : 'false', montantEngage: 1000, montantReception: 1000, dateEngagement: daysAgo(400), dateReception: daysAgo(300),
  })),
]);
const companion = { name: 'Example tracker', scope: { companies: COMPANIES, suppliers: ['SUP-TEST-1'] }, features: { fileExchange: true } };

const mock = await startMockTalentia({ autoSignedIn: true, orders, companyChoices: COMPANIES });
const service = new TalentiaService({ baseUrl: mock.url });
try {
  if ((await service.connect()).status !== 'connected') throw new Error('not connected');
  await service.receptionLoad;
  await service.closedLoad;
  await mock.setScenario({ latencyMs: LATENCY });
  let t = performance.now();
  const got = await service.exportLists(COMPANIES);
  const scoped = exportOrders({ read: got.orders, failed: got.failed, companion });
  console.log(`lists of ${COMPANIES.length} companies: ${Math.round(performance.now() - t)} ms, ${got.orders.length} POs, ${scoped.length} in scope`);
  let kept = null;
  const run = async (label) => {
    const start = performance.now();
    const before = mock.state.requests.length;
    const doc = await collectSnapshot({ service, orders: scoped, companion, today: todayIso(), previous: kept, onReads: (r) => { kept = { v: 1, items: r }; } });
    const ms = performance.now() - start;
    console.log(`${label}: ${(ms / 1000).toFixed(1)} s for ${doc.pos.length} POs (${Math.round(ms / doc.pos.length)} ms each), ${mock.state.requests.length - before} requests to Talentia`);
    return doc;
  };
  await run('first export');
  // Its pages' reads forgotten: only what the export kept is taken again.
  service.details.clear();
  await run('again, nothing changed');
  // A few POs received since: their row in Talentia's list says so, they are read again.
  const changed = scoped.slice(0, 5).map((o) => ({ ...o, received: o.received + 1000, raw: { ...o.raw, montantReception: Number(o.raw.montantReception || 0) + 1000 } }));
  scoped.splice(0, 5, ...changed);
  service.details.clear();
  await run('again, 5 POs changed');
} finally {
  await mock.close();
}

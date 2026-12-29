// Refresh data.json snapshot from Binged's weekly lists.
// Run by GitHub Actions daily; the addon serves this snapshot whenever
// live fetching is rate-limited, so catalogs are never empty.
const fs = require('fs');
const path = require('path');
const { fetchWeeklyEntries } = require('../server');

(async () => {
  const entries = await fetchWeeklyEntries();
  if (!entries.length) throw new Error('no entries fetched');
  const out = { updatedAt: new Date().toISOString(), entries };
  fs.writeFileSync(path.join(__dirname, '..', 'data.json'), JSON.stringify(out, null, 1));
  console.log(`Wrote ${entries.length} entries`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

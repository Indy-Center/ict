// Builds src/lib/server/airports.json, airport positions for the direction-of-flight check,
// from OurAirports' public-domain list (https://ourairports.com/data/):
//
//   curl -sL https://davidmegginson.github.io/ourairports-data/airports.csv -o airports.csv
//   node scripts/airports.mjs airports.csv
//
// Keeps large and medium airports everywhere and small ones in the US and Canada, keyed by every
// code a pilot might file (ICAO, GPS code, ident, and the FAA code such as I69), each mapped to
// [latitude, longitude] to two decimals, about a kilometre, which is plenty for a course.
import { readFileSync, writeFileSync } from 'node:fs';

/** One CSV line into fields, with quoted fields that may hold commas. */
function fields(line) {
	const out = [];
	let field = '';
	let quoted = false;
	for (let i = 0; i < line.length; i++) {
		const c = line[i];
		if (quoted) {
			if (c === '"' && line[i + 1] === '"') ((field += '"'), i++);
			else if (c === '"') quoted = false;
			else field += c;
		} else if (c === '"') quoted = true;
		else if (c === ',') (out.push(field), (field = ''));
		else field += c;
	}
	out.push(field);
	return out;
}

const [header, ...lines] = readFileSync(process.argv[2], 'utf8').split(/\r?\n/).filter(Boolean);
const col = Object.fromEntries(fields(header).map((name, i) => [name, i]));

const airports = {};
for (const line of lines) {
	const row = fields(line);
	const type = row[col.type];
	const country = row[col.iso_country];
	const keep =
		type === 'large_airport' ||
		type === 'medium_airport' ||
		(type === 'small_airport' && (country === 'US' || country === 'CA'));
	if (!keep) continue;
	const position = [
		Math.round(Number(row[col.latitude_deg]) * 100) / 100,
		Math.round(Number(row[col.longitude_deg]) * 100) / 100
	];
	const codes = [row[col.icao_code], row[col.gps_code], row[col.ident]];
	if (country === 'US') codes.push(row[col.local_code]);
	for (const code of codes) {
		if (/^[A-Z0-9]{3,4}$/.test(code) && !(code in airports)) airports[code] = position;
	}
}

writeFileSync('src/lib/server/airports.json', JSON.stringify(airports) + '\n');
console.log(`${Object.keys(airports).length} codes`);

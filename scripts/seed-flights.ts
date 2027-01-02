/**
 * `npm run db:seed:local`: invented flights in the local database, in every state the routing audit
 * shows, and some on each sweatbox for `/routing?demo`. Migrate first. Callsigns start SEED; running
 * it again replaces them and nothing else.
 *
 * It opens the same SQLite file under .wrangler/ as `npm run dev`, never a database on Cloudflare.
 */
import { like } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import { getPlatformProxy } from 'wrangler';
import { flights, type NewFlight } from '../src/lib/server/db/schema.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const now = Date.now();
const ago = (ms: number) => new Date(now - ms);

/** A flight seen first at `seen`, listed five minutes later and gone half an hour after it. */
function flight(callsign: string, seen: Date, changes: Partial<NewFlight> = {}): NewFlight {
	const later = (minutes: number) => new Date(seen.getTime() + minutes * MINUTE);
	return {
		universe: 'live',
		callsign,
		departure: 'KIND',
		arrival: 'KORD',
		center: 'ZID',
		origin: 'feed',
		firstRoute: 'SMPXX DCT SMPYY',
		lastRoute: 'SMPXX DCT SMPYY',
		aircraft: 'B738/M-SDGIRW/LB1',
		aircraftFaa: 'B738/L',
		aircraftShort: 'B738',
		altitude: '24000',
		remarks: 'PBN/A1C1D1 /V/',
		settlementKind: 'valid',
		settlementReason: 'as-filed',
		assignedRoute: 'SMPXX SMPYY',
		assignedSource: 'adar',
		assignedId: '900001',
		navDeparture: 'shown',
		navArrival: 'shown',
		navPointToPoint: 'shown',
		departedAt: later(30),
		departedRoute: 'SMPXX DCT SMPYY',
		coverage: 'none',
		result: 'as-filed',
		firstSeenAt: seen,
		lastSeenAt: later(30),
		lastConnectedAt: later(30),
		...changes
	};
}

/** What the rules said of a flight that needed a reroute. */
const REROUTE: Partial<NewFlight> = {
	settlementKind: 'issue',
	settlementReason: 'reroute',
	assignedRoute: 'SMPAA SMPAB SMPAR1',
	assignedId: '900002',
	neededReroute: true
};
/** Departed on the route it was assigned. */
const AMENDED: Partial<NewFlight> = {
	...REROUTE,
	lastRoute: 'SMPAA SMPAB SMPAR1',
	departedRoute: 'SMPAA SMPAB SMPAR1',
	result: 'amended'
};
const OPEN = { departedAt: null, departedRoute: null, coverage: null, result: null };

/**
 * As flights are recorded now: what the plan said of each criteria the assigned route names. The
 * rest here are as they were before that, with three states by ICT's own criteria.
 */
const judged = (...criteria: [id: string, state: 'shown' | 'unsure'][]): Partial<NewFlight> => ({
	assignedCriteria: criteria.map(([id, state]) => ({ facility: 'SMP', id, state })),
	navDeparture: null,
	navArrival: null,
	navPointToPoint: null
});

const covered = (coverage: 'cab' | 'tracon' | 'center', coverageCallsign: string) => ({
	coverage,
	coverageCallsign
});
const listed = (seen: Date, listedPosition: string | null) => ({
	listedAt: new Date(seen.getTime() + 5 * MINUTE),
	listedPosition
});
const chosen = (seen: Date, choicePosition: string, changes: Partial<NewFlight>) => ({
	choiceAgainst: 'SMPXX DCT SMPYY',
	choiceCid: '1000001',
	choicePosition,
	choiceAt: new Date(seen.getTime() + 10 * MINUTE),
	...changes
});

/** One flight for each state, the newest of them all, a minute apart in this order. */
const STATES: ((seen: Date) => Partial<NewFlight>)[] = [
	// SEED1: not ended, needs a reroute, on a list. Its route names two criteria, one assumed.
	(seen) => ({
		...REROUTE,
		...OPEN,
		...listed(seen, 'IND_GND'),
		...judged(['SMP-AREA', 'shown'], ['SMP-IN', 'unsure'])
	}),
	// SEED2: a prefile, not ended, with nothing asked of it. Its route's one criteria is shown.
	() => ({ ...OPEN, lastConnectedAt: null, ...judged(['SMP-IN', 'shown']) }),
	// SEED3: left without departing.
	(seen) => ({
		...REROUTE,
		...OPEN,
		result: 'left',
		leftAt: new Date(seen.getTime() + 40 * MINUTE)
	}),
	// SEED4: coverage unknown.
	() => ({ ...REROUTE, coverage: 'unknown' }),
	// SEED5 and 6: unstaffed; departed as filed, and with something else.
	() => REROUTE,
	() => ({ ...REROUTE, departure: 'KLEX', departedRoute: 'SMPCC SMPCD', result: 'other' }),
	// SEED7 and 8: staffed, tool not open; departed as filed, and amended anyway.
	() => ({ ...REROUTE, ...covered('center', 'IND_CTR'), departure: 'KCMH' }),
	() => ({ ...AMENDED, ...covered('tracon', 'IND_APP') }),
	// SEED9: staffed, on a list, amended.
	(seen) => ({ ...AMENDED, ...covered('cab', 'IND_GND'), ...listed(seen, 'IND_GND') }),
	// SEED10: kept as filed, coordination confirmed.
	(seen) => ({
		...REROUTE,
		...covered('cab', 'IND_GND'),
		...listed(seen, 'IND_GND'),
		...chosen(seen, 'IND_GND', { choiceKind: 'kept-filed', choiceCoordinated: true })
	}),
	// SEED11: an ADR matched by a crossing line, RNAV 1 assumed on departure, given another route
	// that needed coordination. Listed first for traffic management, so with no position.
	(seen) => ({
		...REROUTE,
		...covered('tracon', 'SDF_APP'),
		...listed(seen, null),
		departure: 'KSDF',
		arrival: 'KMEM',
		aircraft: 'B738/M-SDGW/LB1',
		remarks: '/V/',
		assignedRoute: 'SMPGA1 SMPGB SMPYY',
		assignedSource: 'adr',
		assignedId: 'SMP21',
		assignedLabel: 'SMP21 · line DL999',
		adrMatch: 'line',
		navDeparture: 'unsure',
		...chosen(seen, 'SDF_APP', {
			choiceKind: 'assigned',
			choiceRoute: 'SMPFC SMPFD',
			choiceSource: 'cdr',
			choiceId: 'SMPCDR02',
			choiceLabel: 'SMPCDR02',
			choiceCoordinated: true
		}),
		departedRoute: 'SMPFC SMPFD',
		result: 'other'
	}),
	// SEED12: a filed CDR coordinated: it needed no reroute.
	(seen) => ({
		...covered('cab', 'IND_TWR'),
		...listed(seen, 'IND_TWR'),
		settlementKind: 'issue',
		settlementReason: 'coordinate',
		assignedRoute: 'SMPFC SMPFD',
		assignedSource: 'cdr',
		assignedId: 'SMPCDR02',
		assignedLabel: 'SMPCDR02',
		firstRoute: 'SMPFC SMPFD',
		lastRoute: 'SMPFC SMPFD',
		departedRoute: 'SMPFC SMPFD',
		...chosen(seen, 'IND_TWR', {
			choiceKind: 'coordinated',
			choiceAgainst: 'SMPFC SMPFD',
			choiceCoordinated: true
		})
	}),
	// SEED13: no route fits, so none was assigned; a DC-6 with no RNAV and no route filed.
	() => ({
		settlementReason: 'no-route',
		assignedRoute: null,
		assignedSource: null,
		assignedId: null,
		firstRoute: '',
		lastRoute: '',
		departedRoute: '',
		aircraft: 'DC6/M-SDF/C',
		aircraftFaa: 'DC6/A',
		aircraftShort: 'DC6',
		altitude: '11000',
		remarks: '',
		navDeparture: 'ruled-out',
		navArrival: 'ruled-out',
		navPointToPoint: 'ruled-out'
	}),
	// SEED14: recorded before it was settled.
	() => ({
		...OPEN,
		settlementKind: null,
		settlementReason: null,
		assignedRoute: null,
		assignedSource: null,
		assignedId: null,
		navDeparture: null,
		navArrival: null,
		navPointToPoint: null
	}),
	// SEED15 and 16: from an airport of ZYY, an invented center; unstaffed, and amended.
	() => ({ ...REROUTE, center: 'ZYY', departure: 'KYYA' }),
	() => ({ ...AMENDED, ...covered('tracon', 'YYA_APP'), center: 'ZYY', departure: 'KYYA' }),
	// SEED17: no center, so only under "All centers", and who covered it can't be known.
	() => ({ center: null, coverage: 'unknown' }),
	// SEED18: assigned a route with no fix in it, and amended to it.
	() => ({
		...AMENDED,
		...covered('tracon', 'SDF_APP'),
		departure: 'KSDF',
		arrival: 'KIND',
		assignedRoute: 'DIRECT',
		lastRoute: 'DCT',
		departedRoute: 'DCT'
	})
];

const rows = STATES.map((state, i) => {
	const seen = ago((i + 1) * MINUTE);
	return flight(`SEED${i + 1}`, seen, state(seen));
});
// Enough that the default range, today and the six UTC days before it, runs to a second page.
for (let i = 0; i < 46; i++) {
	const state = i % 3 === 0 ? { ...AMENDED, ...covered('center', 'IND_CTR') } : {};
	rows.push(flight(`SEED${101 + i}`, ago(60 * MINUTE + i * 120 * MINUTE), state));
}
// Outside the default range, and never in the audit.
rows.push(flight('SEED900', ago(20 * DAY)));
rows.push(flight('SEED901', ago(MINUTE), { ...AMENDED, universe: 'sweatbox1' }));

/** Filed by an instructor on a sweatbox: nothing but its plan is on the row until it departs. */
const typed = (callsign: string, route: string, changes: Partial<NewFlight> = {}): NewFlight => ({
	universe: 'sweatbox1',
	callsign,
	departure: 'KIND',
	arrival: 'KORD',
	origin: 'typed',
	filedByCid: '1000009',
	firstRoute: route,
	lastRoute: route,
	aircraft: 'B738/M-SDGIRW/LB1',
	aircraftFaa: 'B738/L',
	aircraftShort: 'B738',
	altitude: '24000',
	remarks: 'PBN/A1C1D1 /V/',
	firstSeenAt: ago(10 * MINUTE),
	lastSeenAt: ago(10 * MINUTE),
	...changes
});
// For `/routing?demo=IND_GND&universe=sweatbox1`, and the same on sweatbox2.
rows.push(
	// Needs a reroute; and the same flight on the other sweatbox.
	typed('SEED911', 'SMPXX SMPYY'),
	typed('SEED911', 'SMPXX SMPYY', { universe: 'sweatbox2' }),
	// Filed the route that applies: valid.
	typed('SEED912', 'SMPAA SMPAB SMPAR1'),
	// From an airport IND's tower doesn't watch.
	typed('SEED913', 'SMPXX SMPYY', { departure: 'KSDF', arrival: 'KATL', altitude: '37000' }),
	// Departed: on no list.
	typed('SEED914', 'SMPXX SMPYY', { departedAt: ago(MINUTE), departedRoute: 'SMPXX SMPYY' })
);

const { env, dispose } = await getPlatformProxy<{ DB: D1Database }>({ remoteBindings: false });
try {
	const db = drizzle(env.DB);
	await db.delete(flights).where(like(flights.callsign, 'SEED%'));
	for (const row of rows) await db.insert(flights).values(row);
	console.log(`Seeded ${rows.length} invented flights, callsigns SEED1 to SEED914.`);
} finally {
	await dispose();
}

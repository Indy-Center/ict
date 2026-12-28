import { dev } from '$app/environment';
import { fail, type RequestEvent } from '@sveltejs/kit';
import { parseAltitude } from '$lib/routing/flight';
import type { RuledFlight, Watch } from '$lib/routing/listed';
import { canReturn } from '$lib/routing/overrides';
import { needsCoordination, type SettledRoute } from '$lib/routing/settle';
import { NAVIGATIONS, SWEATBOXES } from '$lib/routing/wording';
import { isAuditor } from '$lib/server/auditor';
import { rowKey } from '$lib/server/choices';
import { demoMember } from '$lib/server/demo';
import { sharedView, VIEW_COOKIE } from '$lib/routing/preferences';
import { markListed, saveChoice, type NewChoice } from '$lib/server/record';
import { amendFlight, deleteFlights, fileFlight } from '$lib/server/sweatbox';
import { watchAs, type Watcher } from '$lib/server/watch';
import type { Actions, PageServerLoad } from './$types';

type Visit = Pick<RequestEvent, 'fetch' | 'platform' | 'locals' | 'url'>;

/**
 * Who is asking, and where their flights and routes are read.
 *
 * Dev only, `?demo`: invented flights in every state, against the sample routes. `?demo=IND_APP`
 * shows them as that position sees them, `?demo=none` as someone on no position does.
 * `&universe=sweatbox1` (or `sweatbox2`) puts the position on that sweatbox, and `&instructor`
 * makes the member an instructor there. Choices are kept in the local database, as the page's are.
 */
function visitor({ fetch, platform, locals, url }: Visit) {
	const env = platform?.env;
	if (dev && url.searchParams.has('demo')) {
		const universe = url.searchParams.get('universe');
		const member = demoMember(
			fetch,
			url.searchParams.get('demo') ?? '',
			universe === 'sweatbox1' || universe === 'sweatbox2' ? universe : 'live',
			url.searchParams.has('instructor')
		);
		return { ...member, demo: true, env: { DB: env?.DB } };
	}
	const now = new Date();
	return { fetcher: fetch, session: locals.session, now, feedKey: undefined, demo: false, env };
}

const watchFor = ({ fetcher, env, session, now, feedKey }: ReturnType<typeof visitor>) =>
	watchAs(fetcher, env, session, now, feedKey);

/** The member's lists, null when they can't be read; what is on them is marked as listed. */
async function readLists(
	who: ReturnType<typeof visitor>,
	view: string | undefined
): Promise<Watch | null> {
	try {
		const { watch, watcher } = await watchFor(who);
		if (watcher) await keepListed(watch, watcher, who, view);
		return watch;
	} catch (error) {
		console.error('Watch unavailable', error);
		return null;
	}
}

/**
 * Records the first time a live flight is on a controller's page (ict 0015). Not one at an airport
 * the page isn't listing: one the member turned off, or one staffed below them that they haven't
 * asked to see (the user, 2026-12-28). Those are settings their browser keeps, and it says which
 * airports in a cookie, `view`. Until it has, for the lists the member has now, nothing is marked
 * that a setting could leave out: a mark can't be taken back. Failing never costs the member their
 * lists.
 */
async function keepListed(
	{ scope, flights, valid }: Watch,
	{ universe, callsign, open }: Watcher,
	{ env, now }: ReturnType<typeof visitor>,
	view: string | undefined
) {
	if (!env?.DB || universe !== 'live') return;
	const told = sharedView(view, scope);
	if (!told && scope.kind === 'pick') return;
	const hidden = told ?? new Set('staffed' in scope ? scope.staffed : []);
	const ids = [...flights, ...valid].flatMap((flight) => {
		const row = open.get(rowKey(flight));
		return row && row.listedAt === null && !hidden.has(flight.departure) ? [row.id] : [];
	});
	if (ids.length === 0) return;
	try {
		// One who picks their airports isn't working any of them.
		await markListed(env.DB, ids, scope.kind === 'pick' ? null : callsign, now);
	} catch (error) {
		console.error("Couldn't record which flights were listed", error);
	}
}

export const load: PageServerLoad = async (event) => {
	// The page re-runs this every 15 seconds to refresh the list.
	event.depends('app:watch');
	const who = visitor(event);
	// The hook sends members who are signed out away; this is identity failing to answer.
	if (!who.session) return { signedIn: false, openAll: false, sample: false, watch: null };
	// `&auditor` stands in for the audit's role on the demo, here and on the audit itself.
	const audit = who.demo ? '/routing/audit?demo&auditor' : '/routing/audit';
	return {
		signedIn: true,
		// Dev only, as the demo is.
		openAll: who.demo && event.url.searchParams.has('open'),
		// Without the CMS, the routes are invented and the page says so.
		sample: who.demo || event.platform?.env?.ROUTES_SOURCE !== 'cms',
		watch: await readLists(who, event.cookies.get(VIEW_COOKIE)),
		auditLink: isAuditor(event) ? audit : undefined,
		// For every member, on a position or not: it needs none.
		searchLink: who.demo ? '/routing/search?demo' : '/routing/search'
	};
};

/** What a controller asks for, before who they are. `needsCoordination`: it must be confirmed. */
type Asked = Pick<NewChoice, 'kind' | 'route'> & { needsCoordination: boolean };
type Field = (name: string) => string;

/** A form writes a line break its own way, so routes are compared without their spacing. */
const spaced = (text: string) => text.split(/\s+/).filter(Boolean).join(' ');

/**
 * Saves a choice about the flight the form names by `callsign`, `departure`, `arrival` and
 * `filedRoute`, as its row showed them. `ask` makes the choice from the flight as the rules alone
 * have it and the routes its row offers: null when it doesn't fit the flight any more, `undo` to
 * take back the one there is.
 *
 * Anyone whose own lists have the flight may (the maintainer, ict 0015), and the last one saved
 * wins. Throws when their lists can't be read.
 */
async function choose(
	event: RequestEvent,
	ask: (flight: RuledFlight, field: Field, offered: Offered[]) => Asked | 'undo' | null
) {
	const form = await event.request.formData();
	const field: Field = (name) => String(form.get(name) ?? '').trim();
	const who = visitor(event);
	const { watch, watcher } = await watchFor(who);

	const key = rowKey({
		callsign: field('callsign'),
		departure: field('departure'),
		arrival: field('arrival')
	});
	const isIt = (flight: Parameters<typeof rowKey>[0]) => rowKey(flight) === key;
	const listed = [...watch.flights, ...watch.valid].find(isIt);
	const lists = listed && watcher?.ruled();
	const flight = lists && [...lists.flights, ...lists.valid].find(isIt);
	const plan = flight && watcher?.feed.get(flight.callsign)?.plan;
	if (!who.session || !watcher || !listed || !flight || !plan) {
		return fail(403, { message: "That flight isn't on your list." });
	}

	const asked =
		spaced(flight.filedRoute) === spaced(field('filedRoute'))
			? ask(flight, field, [...offeredOn(listed), ...offeredOn(flight)])
			: null;
	if (!asked) {
		return fail(409, { message: "That flight's plan changed. Check the row again." });
	}
	const confirmed = field('confirmed') === 'true';
	if (asked !== 'undo' && asked.needsCoordination && !confirmed) {
		return fail(400, { message: 'Confirm the coordination first.' });
	}

	const choice =
		asked === 'undo'
			? null
			: {
					kind: asked.kind,
					route: asked.route,
					coordinated: asked.kind === 'coordinated' || confirmed,
					cid: String(who.session.user.cid),
					position: watcher.callsign
				};
	const { DB } = who.env ?? {};
	if (!DB) throw new Error('No database to keep the choice in');
	await saveChoice(DB, watcher.universe, flight, plan, choice, who.now);
}

type Offered = SettledRoute & { needsCoordination: boolean };

/**
 * The routes a row offers to give instead. Among them, for a filed CDR awaiting coordination, the
 * route that applies (the user, 2026-12-28): it is the rules' own, so nothing to coordinate.
 */
const offeredOn = ({ settlement, others }: Watch['flights'][number] | Watch['valid'][number]) => [
	...(settlement.kind === 'issue' ? (settlement.alternatives ?? []) : []),
	...(settlement.kind === 'issue' && settlement.issue === 'coordinate' && settlement.route
		? [{ ...settlement.route, needsCoordination: false }]
		: []),
	...others
];

/** The most characters the form takes in a field: `SweatboxFlights.svelte` stops typing there. */
const LONGEST = { callsign: 10, departure: 4, arrival: 4, altitude: 7, route: 1000 } as const;

/** The form's fields that must be filled, as a refusal names them. */
const REQUIRED = {
	callsign: 'callsign',
	aircraftType: 'aircraft type',
	departure: 'departure',
	arrival: 'arrival',
	altitude: 'altitude',
	navigation: 'navigation',
	route: 'route'
};

/** An airport as typed, in capitals; three letters are an FAA code, so "IND" is KIND. */
function icao(typed: string) {
	const code = typed.toUpperCase();
	return /^[A-Z]{3}$/.test(code) ? `K${code}` : code;
}

/**
 * What an instructor on a sweatbox acts with, null for anyone else: only they file and delete
 * flights (the maintainer's ruling). Throws when their lists can't be read.
 */
async function instructing(event: RequestEvent) {
	const who = visitor(event);
	const { watch, watcher } = await watchFor(who);
	const { scope, flights, valid } = watch;
	if (!who.session || !watcher || !('instructor' in scope && scope.instructor)) return null;
	const { universe, feed, watched } = watcher;
	if (universe === 'live') return null;
	const { DB } = who.env ?? {};
	if (!DB) throw new Error('No database to keep the flight in');
	const cid = String(who.session.user.cid);
	return { DB, universe, feed, watched, cid, now: who.now, listed: [...flights, ...valid] };
}
type Instructing = NonNullable<Awaited<ReturnType<typeof instructing>>>;

const notInstructing = () =>
	fail(403, { message: 'Only an instructor on a sweatbox can file flights.' });

/**
 * Ends the flights the form names, each `flight` a `rowKey`, whoever filed them. All of them or
 * none: one that is open but not on the instructor's own lists refuses the rest. One no longer open
 * was ended by someone else, which is what was asked.
 */
async function end(
	event: RequestEvent,
	write: (seat: Instructing, named: Instructing['listed']) => Promise<void>
) {
	const seat = await instructing(event);
	if (!seat) return notInstructing();
	const form = await event.request.formData();
	const keys = new Set(form.getAll('flight').map(String));
	const named = seat.listed.filter((flight) => keys.has(rowKey(flight)));
	const listed = new Set(named.map(rowKey));
	const isElsewhere = [...seat.feed.values()].some(({ callsign, plan }) => {
		const key = plan && rowKey({ callsign, departure: plan.departure, arrival: plan.arrival });
		return key !== null && keys.has(key) && !listed.has(key);
	});
	if (isElsewhere) return fail(403, { message: "That flight isn't on your list." });
	await write(seat, named);
}

export const actions: Actions = {
	/** Leave a flight that needs a reroute on the route it filed. */
	keep: (event) =>
		choose(event, ({ settlement }) =>
			settlement.kind === 'issue' && settlement.issue === 'reroute'
				? {
						kind: 'kept-filed',
						route: null,
						needsCoordination: needsCoordination(settlement, 'filed', [])
					}
				: null
		),
	/** The filed CDR was coordinated: asking is the confirmation. */
	coordinated: (event) =>
		choose(event, ({ settlement }) =>
			settlement.kind === 'issue' && settlement.issue === 'coordinate'
				? { kind: 'coordinated', route: null, needsCoordination: false }
				: null
		),
	/** Put an accepted filed CDR back to the route that applies, which never needs coordination. */
	return: (event) =>
		choose(event, ({ settlement }) =>
			settlement.kind === 'valid' && canReturn(settlement)
				? { kind: 'returned', route: settlement.route, needsCoordination: false }
				: null
		),
	/** Give another of the row's routes, named by `source`, `id` and `route`, its text. */
	assign: (event) =>
		choose(event, (_, field, offered) => {
			const route = offered.find(
				({ source, id, text }) =>
					source === field('source') && id === field('id') && text === field('route')
			);
			return route ? { kind: 'assigned', route, needsCoordination: route.needsCoordination } : null;
		}),
	undo: (event) => choose(event, () => 'undo'),
	/** File a flight on the instructor's sweatbox. */
	file: async (event) => {
		const seat = await instructing(event);
		if (!seat) return notInstructing();
		const form = await event.request.formData();
		const field: Field = (name) => String(form.get(name) ?? '').trim();
		const navigation = NAVIGATIONS.find((name) => name === field('navigation'));

		const errors: Record<string, string> = {};
		for (const [name, words] of Object.entries(REQUIRED)) {
			if (!field(name)) errors[name] = `Enter the ${words}.`;
		}
		if (!navigation) errors.navigation = `Enter the ${REQUIRED.navigation}.`;
		for (const [name, most] of Object.entries(LONGEST)) {
			if (field(name).length > most) {
				errors[name] = `Keep the ${REQUIRED[name as keyof typeof LONGEST]} to ${most} characters.`;
			}
		}
		if (field('altitude') && parseAltitude(field('altitude')) === null) {
			errors.altitude = 'Enter an altitude in feet or as a flight level.';
		}
		// An ICAO type code and nothing else (the user, 2026-12-28): two to four letters and digits.
		// A hyphen in it ran into the plan's equipment, so "PA-28R" read as carrying RNAV's `R`.
		const aircraftType = field('aircraftType').toUpperCase();
		if (aircraftType && !/^[A-Z0-9]{2,4}$/.test(aircraftType)) {
			errors.aircraftType = 'Enter the ICAO type code: up to 4 letters and digits, such as B738.';
		}
		const callsign = field('callsign').toUpperCase();
		// As typed when their lists watch that: a field with no ICAO code is watched by its FAA one.
		const asTyped = field('departure').toUpperCase();
		const departure = seat.watched.has(asTyped) ? asTyped : icao(asTyped);
		// One filed from anywhere else is on no list of theirs: they could never see or delete it,
		// and its callsign would be taken until the clean-up (the user, 2026-12-27).
		if (departure && !seat.watched.has(departure)) {
			errors.departure = `${departure} isn't a departure airport on your lists.`;
		}
		if (!navigation || Object.keys(errors).length > 0) return fail(400, { errors });

		const { DB, universe, feed, cid, now } = seat;
		const typed = {
			callsign,
			aircraftType,
			departure,
			arrival: icao(field('arrival')),
			altitude: field('altitude'),
			navigation,
			route: spaced(field('route'))
		};
		if (feed.has(callsign) || !(await fileFlight(DB, universe, typed, cid, now))) {
			const message = `${callsign} is already filed on ${SWEATBOXES[universe]}.`;
			return fail(409, { errors: { callsign: message } });
		}
	},
	/**
	 * The flight the form names (`flight`, a `rowKey`) was amended to the route it is to be given:
	 * its plan now reads that route. A sweatbox has no pilot to refile and no feed to show it.
	 */
	amend: async (event) => {
		const seat = await instructing(event);
		if (!seat) return notInstructing();
		const key = String((await event.request.formData()).get('flight') ?? '');
		const flight = seat.listed.find((listed) => rowKey(listed) === key);
		if (!flight) return fail(403, { message: "That flight isn't on your list." });
		const { settlement } = flight;
		if (settlement.kind !== 'issue' || settlement.issue !== 'reroute' || !settlement.route) {
			return fail(409, { message: `${flight.callsign} has no route to amend to.` });
		}
		await amendFlight(seat.DB, seat.universe, flight, settlement.route.text);
	},
	delete: (event) => end(event, ({ DB, universe }, named) => deleteFlights(DB, universe, named))
};

/**
 * The two lists as `/routing` is sent them: each flight, what the rules and the controllers'
 * choices make of it, and whose airports they are. Types only: the server makes the lists
 * (`src/lib/server/watch.ts`) and the page draws them.
 */
import type { Unchecked } from './candidate';
import type { OtherRoute } from './others';
import type { CriteriaId, JudgedCriteria } from './pbn';
import type { SettledRoute, Settlement } from './settle';

/** The live network and VATSIM's two sweatboxes. Nothing crosses from one to another. */
export type Universe = 'live' | 'sweatbox1' | 'sweatbox2';

/** What a controller decided about a flight. `assigned`: gave it another route that applies. */
export type ChoiceKind = 'kept-filed' | 'coordinated' | 'returned' | 'assigned';

/** A choice as the page is sent it. Who made it is their position: their CID stays on the server. */
export type MadeChoice = {
	kind: ChoiceKind;
	/** The callsign they were working, null for none. */
	position: string | null;
	/** ISO 8601, in UTC. */
	at: string;
};

type ValidSettlement = Extract<Settlement, { kind: 'valid' }>;
type Issue = Extract<Settlement, { kind: 'issue' }>;

/** A settlement once a choice is applied: a flight can also be valid by a controller's word. */
export type FinalSettlement =
	| (Omit<ValidSettlement, 'reason'> & {
			reason: ValidSettlement['reason'] | 'kept-filed' | 'cdr-coordinated' | 'assigned';
	  })
	| Issue;

/** What the page shows about any flight, whichever list it's in. */
export type ListedFlight = {
	callsign: string;
	departure: string;
	arrival: string;
	aircraftType: string;
	/** Feet. */
	altitude: number;
	filedRoute: string;
	/** `prefile` hasn't connected yet; `ground` is connected and not yet moving. */
	status: 'prefile' | 'ground';
	/**
	 * Of the criteria the route that applies names, those the plan neither shows nor rules out: it is
	 * taken to have them (ict 0016). Empty for most flights.
	 */
	assumedCriteria: CriteriaId[];
	/** Other routes the controller could give, best first, for the row's "More routes". */
	others: OtherRoute[];
	/** No route fits, so ERAM's departure routes were looked at, with some for this airport. */
	adrTried: boolean;
	/** The records it was settled without, since ICT can't evaluate them. Empty for most flights. */
	unchecked: Unchecked[];
	/** The controller's choice the row shows, and who made it. Absent while none applies. */
	choice?: MadeChoice;
	/**
	 * When the choice kept for the flight was made, one that doesn't apply included: null once it's
	 * taken back or when there never was one, absent when the flight has no row, or none could be
	 * read. It changes only when a controller acts, which the page's chime goes by (ict 0015).
	 */
	choiceAt?: string | null;
};

/** One flight that needs the controller. */
export type WatchedFlight = ListedFlight & {
	settlement: Omit<Issue, 'alternatives'> & {
		alternatives?: (SettledRoute & Pick<OtherRoute, 'needsCoordination'>)[];
	};
	/** It's here because a controller put it back. */
	returned?: true;
	/**
	 * By the rules alone its filed route is fine: it's here because a controller gave it another.
	 * Keeping the filed route then only takes that choice back, with nothing to coordinate.
	 */
	validAsFiled?: true;
	/**
	 * By the rules alone it filed a CDR still to be coordinated, and a controller gave it a route
	 * instead: marking the CDR coordinated is still open to them, and replaces that route.
	 */
	cdrToCoordinate?: true;
};

/** One flight that needs nothing done, and why. */
export type ValidFlight = ListedFlight & {
	settlement: Extract<FinalSettlement, { kind: 'valid' }>;
	/** Reason `no-route`, though ADRs matched: the plan rules out every one. Absent otherwise. */
	adrsRuledOut?: true;
};

export type Lists = { flights: WatchedFlight[]; valid: ValidFlight[] };

/** What the shared record keeps and the page isn't sent. */
type ForTheRecord = {
	/** What the plan says of each criteria the route that applies names; null when none applies. */
	criteria: JudgedCriteria[] | null;
};

/** A flight as the rules alone settle it, before any controller's choice. */
export type RuledFlight = ForTheRecord &
	(WatchedFlight | (Omit<ValidFlight, 'settlement'> & { settlement: ValidSettlement }));
export type RuledLists = {
	flights: Extract<RuledFlight, WatchedFlight>[];
	valid: Exclude<RuledFlight, WatchedFlight>[];
};

/**
 * Where the member is on: which universe, and whether they're instructing there. `observer`: they
 * opened the position to observe it, so they see its lists and change nothing on them.
 */
export type Seat = { universe: Universe; instructor: boolean; observer: boolean };

/**
 * A member with lists. `unloaded`: the centers, sorted, that own airports of theirs and have no
 * routes loaded, so those airports are left out. Absent when there are none.
 */
type Listing = Seat & { unloaded?: string[] };

export type Watch = {
	/**
	 * Whose airports, of those where routing is supported. `session`: a cab's or TRACON's own. `all`:
	 * a center's, all of that center. `pick`: a position that's no cab, TRACON or center (traffic
	 * management), so the page lets them choose. `offline`: the member isn't on a position, so
	 * there's nothing to show. `unused`: a ramp, which has no use for the tool. `unloaded`: routing
	 * is supported at none of their airports, for want of routes from these centers, sorted.
	 *
	 * `staffed` are the airports among them staffed at a level below. Both lists have their flights
	 * too: the page leaves them out unless the member asks to see them, or is an instructor.
	 */
	scope:
		| (Listing & {
				kind: 'session';
				level: 'cab' | 'tracon';
				callsigns: string[];
				airports: string[];
				staffed: string[];
		  })
		| (Listing & { kind: 'all'; staffed: string[] })
		| (Listing & { kind: 'pick'; airports: string[] })
		| { kind: 'unloaded'; centers: string[] }
		| { kind: 'unused'; callsign: string }
		| { kind: 'offline' };
	/** Both lists have the controllers' choices made already, the same for everyone (ict 0015). */
	flights: WatchedFlight[];
	/** Every other flight considered: each is in exactly one of the two lists (ict 0014). */
	valid: ValidFlight[];
	/** When the CDR list was last uploaded; null before that, or when it can't be read. */
	cdrFile: { uploadedAt: string | null };
};
